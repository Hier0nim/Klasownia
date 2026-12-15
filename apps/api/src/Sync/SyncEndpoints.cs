using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Klasownia.Api.Auth;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Sync;

internal static class SyncEndpoints
{
    private const int DocumentLimit = 5 * 1024 * 1024;
    private const int WorkspaceLimit = 100 * 1024 * 1024;
    // Bound the entire batch, allowing even one maximally escaped 5 MiB document (\uXXXX).
    private const int RequestLimit = 6 * DocumentLimit + 4096;

    public static void MapSyncEndpoints(this WebApplication app)
    {
        var sync = app.MapGroup("/api/sync").RequireAuthorization();
        sync.AddEndpointFilter(async (context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return await next(context);
        });
        sync.MapGet("/", HeadAsync);
        sync.MapGet("/documents", ReadAsync);
        sync.MapPost("/mutations", MutateAsync);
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

    private static async Task<IResult> ReadAsync(Guid workspaceId, long generation, long? after,
        KlasowniaDbContext db, DeviceSessions sessions, IDataProtectionProvider keys, CancellationToken cancellationToken)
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
        var documents = new List<object>();
        var rows = db.Documents.AsNoTracking().Where(d => d.WorkspaceId == workspace.Id);
        rows = after is long cursor ? rows.Where(d => d.Revision > cursor) : rows.Where(d => d.DeletedUtc == null);
        await foreach (var row in rows.AsAsyncEnumerable().WithCancellation(cancellationToken))
        {
            documents.Add(row.DeletedUtc.HasValue
                ? new { row.Key, row.Revision, Deleted = true }
                : new { row.Key, row.Version, row.Revision, Contents = Encoding.UTF8.GetString(row.Read(workspace, keys)) });
        }
        return Results.Ok(new { workspaceId, generation, workspace.Cursor, documents });
    }

    private static async Task<IResult> MutateAsync(HttpRequest request, KlasowniaDbContext db, DeviceSessions sessions,
        IDataProtectionProvider keys, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (!request.HasJsonContentType() ||
            (request.GetTypedHeaders().ContentType?.Charset.Value is { } charset &&
             !charset.Equals("utf-8", StringComparison.OrdinalIgnoreCase)))
        {
            return Results.StatusCode(StatusCodes.Status415UnsupportedMediaType);
        }
        if (request.ContentLength > RequestLimit)
        {
            return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        }
        if (request.HttpContext.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
        {
            limit.MaxRequestBodySize = RequestLimit;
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
                if (Encoding.UTF8.GetByteCount(text) > DocumentLimit)
                {
                    return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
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

        return await CommitAsync(input, contents, db, sessions, keys, clock, cancellationToken);
    }

    private static async Task<IResult> CommitAsync(Mutation input, Dictionary<string, byte[]> contents,
        KlasowniaDbContext db, DeviceSessions sessions, IDataProtectionProvider keys, TimeProvider clock,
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
        var id = workspace.Id;
        var protector = keys.CreateProtector("MutationReceipt.v1", id.ToString("D"), input.MutationId.ToString("D"));
        var receipt = await db.MutationReceipts.SingleOrDefaultAsync(r => r.WorkspaceId == id &&
            r.MutationId == input.MutationId, cancellationToken);
        if (receipt is not null)
        {
            return CryptographicOperations.FixedTimeEquals(protector.Unprotect(receipt.ProtectedHash), hash)
                ? Accepted(input, receipt.Cursor) : Results.Conflict(new { Code = "mutationIdReused" });
        }
        if (CheckCursor(workspace, input.BaseCursor) is { } invalid)
        {
            return invalid;
        }
        var changedKeys = input.Changes.Select(c => c.Key).ToArray();
        var documents = db.Documents.Where(d => d.WorkspaceId == id);
        var current = await documents.Where(d => changedKeys.Contains(d.Key))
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
        // GCM stores the tag separately, so ciphertext length equals the UTF-8 payload size.
        var otherBytes = await documents.Where(d => d.DeletedUtc == null && !changedKeys.Contains(d.Key))
            .SumAsync(d => (long)d.Ciphertext.Length, cancellationToken);
        if (otherBytes + contents.Values.Sum(bytes => bytes.LongLength) > WorkspaceLimit)
        {
            return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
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
                ? WorkspaceDocument.Tombstone(workspace, change.Key, now)
                : new WorkspaceDocument(workspace, keys, change.Key, contents[change.Key]);
            db.Entry(replacement).State = current.ContainsKey(change.Key) ? EntityState.Modified : EntityState.Added;
        }
        db.MutationReceipts.Add(new MutationReceipt
        {
            WorkspaceId = id,
            MutationId = input.MutationId,
            Cursor = workspace.Cursor,
            CommittedUtc = now,
            ProtectedHash = protector.Protect(hash),
        });
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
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
