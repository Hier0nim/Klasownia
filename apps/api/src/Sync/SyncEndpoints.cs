using System.Text;
using System.Text.Json;
using Klasownia.Api.Auth;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Sync;

internal static partial class SyncEndpoints
{
    // Bound the entire batch, allowing even one maximally escaped 5 MiB document (\uXXXX).
    private const int RequestLimit = 6 * SyncLimits.MaxDocumentBytes + 4096;

    public static void MapSyncEndpoints(this WebApplication app)
    {
        var sync = app.MapGroup("/api/sync").RequireAuthorization();
        sync.WithRequestTimeout("sync");
        sync.AddEndpointFilter(async (context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return await next(context);
        });
        sync.MapGet("/", HeadAsync);
        sync.MapGet("/documents", ReadAsync).RequireRateLimiting("sync-read");
        sync.MapPost("/mutations", MutateAsync).RequireRateLimiting("sync-save");
        sync.MapPost("/initial-upload", FullSetHandler(restore: false)).RequireRateLimiting("sync-transfer");
        sync.MapPost("/restore", FullSetHandler(restore: true)).RequireRateLimiting("sync-transfer");
    }

    // A revocation may have committed between cookie validation and this transaction.
    private static Task<Workspace?> CurrentAsync(KlasowniaDbContext db, DeviceSessions sessions,
        CancellationToken cancellationToken)
    {
        var session = sessions.Current;
        return db.Workspaces.SingleOrDefaultAsync(w => w.Id == session.WorkspaceId &&
            db.DeviceSessions.Any(s => s.Id == session.Id && s.WorkspaceId == w.Id), cancellationToken);
    }

    private static async Task<IResult> HeadAsync(KlasowniaDbContext db, DeviceSessions sessions,
        CancellationToken cancellationToken)
    {
        var workspace = await CurrentAsync(db, sessions, cancellationToken);
        return workspace is null ? Results.Unauthorized() : Results.Ok(new
        {
            WorkspaceId = workspace.Id,
            workspace.Generation,
            workspace.Cursor,
            workspace.MinimumCursor,
        });
    }

    private static IResult? CheckScope(Workspace workspace, Guid workspaceId, long generation)
    {
        if (workspace.Id != workspaceId)
        {
            return Results.Conflict(new { Code = "workspaceChanged" });
        }
        return workspace.Generation == generation ? null :
            Results.Conflict(new { Code = "generationChanged", workspace.Generation, workspace.Cursor });
    }

    private static IResult? CheckCursor(Workspace workspace, long cursor)
    {
        if (cursor < workspace.MinimumCursor)
        {
            return Results.Json(new { Code = "historyExpired", workspace.Generation, workspace.MinimumCursor, workspace.Cursor },
                statusCode: StatusCodes.Status410Gone);
        }
        return cursor > workspace.Cursor ? Results.BadRequest(new { Code = "futureCursor" }) : null;
    }

    private static async Task<IResult> ReadAsync(Guid workspaceId, long generation, long? after, HttpResponse response,
        KlasowniaDbContext db, DeviceSessions sessions, CancellationToken cancellationToken)
    {
        if (generation is < 0 or > Mutation.MaxCounter || after is < 0 or > Mutation.MaxCounter)
        {
            return Results.BadRequest();
        }
        // A deferred transaction pins one WAL snapshot without reserving the writer lock.
        await db.Database.OpenConnectionAsync(cancellationToken);
        var connection = (SqliteConnection)db.Database.GetDbConnection();
        await using var snapshot = connection.BeginTransaction(deferred: true);
        await using var transaction = await db.Database.UseTransactionAsync(snapshot, cancellationToken);
        var workspace = await CurrentAsync(db, sessions, cancellationToken);
        if (workspace is null)
        {
            return Results.Unauthorized();
        }
        if (CheckScope(workspace, workspaceId, generation) is { } denied)
        {
            return denied;
        }
        if (after.HasValue && CheckCursor(workspace, after.Value) is { } invalid)
        {
            return invalid;
        }
        using var documents = db.DocumentsFor(workspace);
        // Stream inside the pinned snapshot. No complete JSON response exists until every row succeeds.
        response.ContentType = "application/json; charset=utf-8";
        using var writer = new Utf8JsonWriter(response.BodyWriter);
        const int segment = 16 * 1024;
        long flushed = 0;
        writer.WriteStartObject();
        writer.WriteString("workspaceId", workspaceId);
        writer.WriteNumber("generation", generation);
        writer.WriteNumber("cursor", workspace.Cursor);
        writer.WriteStartArray("documents");
        var rows = documents.Rows.AsNoTracking();
        rows = after is long cursor ? rows.Where(d => d.Revision > cursor) : rows.Where(d => d.DeletedUtc == null);
        await foreach (var row in rows.AsAsyncEnumerable().WithCancellation(cancellationToken))
        {
            writer.WriteStartObject();
            writer.WriteString("key", row.Key);
            if (row.DeletedUtc.HasValue)
            {
                writer.WriteNumber("revision", row.Revision);
                writer.WriteBoolean("deleted", true);
            }
            else
            {
                writer.WriteNumber("version", row.Version);
                writer.WriteNumber("revision", row.Revision);
                writer.WritePropertyName("contents");
                var bytes = documents.Read(row);
                // Bound escaping buffers and wait for slow clients before decrypting more rows.
                var offset = 0;
                do
                {
                    var size = Math.Min(segment, bytes.Length - offset);
                    writer.WriteStringValueSegment(bytes.AsSpan(offset, size), offset + size == bytes.Length);
                    offset += size;
                    if (offset < bytes.Length)
                    {
                        await FlushAsync();
                    }
                } while (offset < bytes.Length);
            }
            writer.WriteEndObject();
            if (writer.BytesCommitted + writer.BytesPending - flushed >= segment)
            {
                await FlushAsync();
            }
        }
        writer.WriteEndArray();
        writer.WriteEndObject();
        await FlushAsync();
        return Results.Empty;

        async Task FlushAsync()
        {
            writer.Flush();
            flushed = writer.BytesCommitted;
            var result = await response.BodyWriter.FlushAsync(cancellationToken);
            if (result.IsCanceled || result.IsCompleted)
            {
                throw new OperationCanceledException(cancellationToken);
            }
        }
    }

    private static IResult TooLarge(string code, int limitBytes) =>
        Results.Json(new { code, limitBytes }, statusCode: StatusCodes.Status413PayloadTooLarge);

    private static IResult? CheckBody(HttpRequest request, int requestLimit)
    {
        if (!request.HasJsonContentType() ||
            (request.GetTypedHeaders().ContentType?.Charset.Value is { } charset &&
             !charset.Equals("utf-8", StringComparison.OrdinalIgnoreCase)))
        {
            return Results.StatusCode(StatusCodes.Status415UnsupportedMediaType);
        }
        if (request.ContentLength > requestLimit)
        {
            return TooLarge("requestTooLarge", requestLimit);
        }
        if (request.HttpContext.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
        {
            limit.MaxRequestBodySize = requestLimit;
        }
        return null;
    }

    private static async Task<IResult> MutateAsync(HttpRequest request, KlasowniaDbContext db, DeviceSessions sessions,
        TimeProvider clock, SyncHints hints, SyncLimits limits, CancellationToken cancellationToken)
    {
        if (CheckBody(request, RequestLimit) is { } invalid)
        {
            return invalid;
        }
        Mutation? input;
        var contents = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        try
        {
            input = await request.ReadFromJsonAsync<Mutation>(Mutation.JsonOptions, cancellationToken);
            if (input is null || !input.IsValid())
            {
                return Results.BadRequest();
            }
            foreach (var change in input.Changes)
            {
                if (change.Contents is not { } text)
                {
                    continue;
                }
                if (Encoding.UTF8.GetByteCount(text) > SyncLimits.MaxDocumentBytes)
                {
                    return TooLarge("documentTooLarge", limits.DocumentBytes);
                }
                var bytes = Encoding.UTF8.GetBytes(text);
                if (!Mutation.ValidContents(bytes))
                {
                    return Results.BadRequest();
                }
                contents.Add(change.Key, bytes);
            }
        }
        catch (JsonException)
        {
            return Results.BadRequest();
        }
        catch (BadHttpRequestException error) when (error.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return TooLarge("requestTooLarge", RequestLimit);
        }

        return await CommitAsync(input, contents, db, sessions, clock, hints, limits, cancellationToken);
    }

    private static async Task<IResult> CommitAsync(Mutation input, Dictionary<string, byte[]> contents,
        KlasowniaDbContext db, DeviceSessions sessions, TimeProvider clock, SyncHints hints, SyncLimits limits,
        CancellationToken cancellationToken)
    {
        var hash = input.Hash();
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var workspace = await CurrentAsync(db, sessions, cancellationToken);
        if (workspace is null)
        {
            return Results.Unauthorized();
        }
        if (CheckScope(workspace, input.WorkspaceId, input.Generation) is { } denied)
        {
            return denied;
        }
        if (await db.CheckReceiptAsync(workspace.Id, input.MutationId, hash, cancellationToken) is { } receipt)
        {
            return receipt.Matches
                ? Accepted(input, receipt.Cursor) : Results.Conflict(new { Code = "mutationIdReused" });
        }
        if (CheckCursor(workspace, input.BaseCursor) is { } invalid)
        {
            return invalid;
        }
        var changedKeys = input.Changes.Select(c => c.Key).ToArray();
        using var documents = db.DocumentsFor(workspace);
        var current = await documents.Rows.Where(d => changedKeys.Contains(d.Key))
            .Select(d => new { d.Key, d.Revision, Deleted = d.DeletedUtc != null })
            .ToDictionaryAsync(d => d.Key, StringComparer.Ordinal, cancellationToken);
        var conflicts = new List<Conflict>();
        foreach (var change in input.Changes)
        {
            current.TryGetValue(change.Key, out var row);
            var revision = row?.Revision ?? 0;
            var deleted = row?.Deleted ?? false;
            if (revision != change.ExpectedRevision || (change.Deleted && deleted))
            {
                conflicts.Add(new(change.Key, revision, deleted));
            }
        }
        if (conflicts.Count > 0)
        {
            return Results.Conflict(new { Code = "revisionConflict", workspace.Generation, conflicts });
        }
        if (contents.Values.Any(bytes => bytes.Length > limits.DocumentBytes))
        {
            return TooLarge("documentTooLarge", limits.DocumentBytes);
        }
        var otherBytes = await documents.LiveBytesExceptAsync(changedKeys, cancellationToken);
        if (otherBytes + contents.Values.Sum(bytes => bytes.LongLength) > limits.WorkspaceBytes)
        {
            return TooLarge("workspaceTooLarge", limits.WorkspaceBytes);
        }
        if (workspace.Cursor >= Mutation.MaxCounter)
        {
            return Results.Conflict(new { Code = "cursorExhausted" });
        }
        workspace.Cursor++;
        var now = clock.GetUtcNow().UtcDateTime;
        foreach (var change in input.Changes)
        {
            var replacement = change.Deleted
                ? documents.CreateTombstone(change.Key, now)
                : documents.CreateReplacement(change.Key, contents[change.Key]);
            db.Entry(replacement).State = current.ContainsKey(change.Key) ? EntityState.Modified : EntityState.Added;
        }
        db.AddReceipt(workspace, input.MutationId, hash, now);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        hints.Changed(workspace.Id, workspace.Generation, workspace.Cursor);
        return Accepted(input, workspace.Cursor);
    }

    private sealed record Conflict(string Key, long Revision, bool Deleted);

    private static IResult Accepted(Mutation input, long cursor) => Results.Ok(new
    {
        input.MutationId,
        input.Generation,
        cursor,
        Revisions = input.Changes.Select(change => new { change.Key, Revision = cursor }),
    });
}
