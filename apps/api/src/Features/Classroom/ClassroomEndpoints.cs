using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Klasownia.Api.Auth;
using Klasownia.Api.Classroom;
using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Classroom.SyncContract;

namespace Klasownia.Api;

internal static class ClassroomEndpoints
{
    private const int UploadLimit = 16 * 1024 * 1024;
    // An ordinary score edit includes both the original and the edited game.
    private const int GameLimit = 7 * 1024 * 1024;

    internal static void MapClassroom(this WebApplication app)
    {
        var sync = app.MapGroup("/api/sync").RequireAuthorization();
        sync.WithGroupName("classroom");
        sync.WithRequestTimeout("sync");
        sync.AddEndpointFilter(async (context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            try
            {
                return await next(context);
            }
            catch (StaleEditException)
            {
                return Results.Conflict(new { code = "conflict" });
            }
            catch (Exception error) when (error is JsonException or InvalidEditException)
            {
                return Results.BadRequest(new { code = "invalid" });
            }
        });
        sync.MapGet("/", HeadAsync).Produces<Head>();
        sync.MapGet("/pull", PullAsync).RequireRateLimiting("sync-read").Produces<Pull>();
        sync.MapPost("/write", (HttpContext http, KlasowniaDbContext db, DeviceSessions sessions,
            TimeProvider clock, ChangeNotifications changes, CancellationToken token) =>
            WriteAsync(false, http, db, sessions, clock, changes, token))
            .RequireRateLimiting("sync-save").Accepts<Batch>("application/json").Produces<Receipt>();
        sync.MapPost("/replace", (HttpContext http, KlasowniaDbContext db, DeviceSessions sessions,
            TimeProvider clock, ChangeNotifications changes, CancellationToken token) =>
            WriteAsync(true, http, db, sessions, clock, changes, token))
            .RequireRateLimiting("sync-transfer").Accepts<Replacement>("application/json").Produces<Receipt>();
    }

    // Recheck the cookie's device inside the same transaction that reads or edits the classroom.
    private static Task<Workspace?> CurrentAsync(KlasowniaDbContext db, DeviceSession device,
        CancellationToken cancellationToken) =>
        db.Workspaces.SingleOrDefaultAsync(w => w.Id == device.WorkspaceId &&
            db.DeviceSessions.Any(d => d.Id == device.Id && d.WorkspaceId == w.Id), cancellationToken);

    private static async Task<IResult> HeadAsync(KlasowniaDbContext db, DeviceSessions sessions,
        CancellationToken cancellationToken)
    {
        var workspace = await CurrentAsync(db, sessions.Current, cancellationToken);
        return workspace is null ? Results.Unauthorized() : Results.Ok(new Head(workspace.Id, workspace.Generation,
            workspace.Cursor, workspace.EmailHash is not null, workspace.Cursor == 0 && !sessions.Current.IsPaired));
    }

    private static async Task<IResult> PullAsync(Guid workspaceId, Guid? generation, long cursor,
        KlasowniaDbContext db, DeviceSessions sessions, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var workspace = await CurrentAsync(db, sessions.Current, cancellationToken);
        if (workspace is null || workspace.Id != workspaceId)
        {
            return Results.Unauthorized();
        }
        if (cursor < 0 || cursor > workspace.Cursor || (generation is null ? cursor != 0 : generation != workspace.Generation))
        {
            return Results.Conflict(new { code = "generation" });
        }
        var pull = new Pull(workspaceId, workspace.Generation, workspace.Cursor, [], []);
        if (cursor != workspace.Cursor)
        {
            var revisions = await db.Set<RecordRevision>().AsNoTracking()
                .Where(x => x.WorkspaceId == workspaceId && x.Cursor > cursor).ToListAsync(cancellationToken);
            var targets = revisions.Where(x => !x.Deleted).Select(x => x.Target).ToHashSet();
            using var protector = db.ProtectRows(workspace);
            var values = await new Groups(db, protector).ReadAsync(workspaceId, targets, cancellationToken);
            foreach (var item in await new Games(db, protector).ReadAsync(workspaceId, targets, cancellationToken))
            {
                values.Add(item.Key, item.Value);
            }
            foreach (var item in await new Cabinets(db, protector).ReadAsync(workspaceId, targets, cancellationToken))
            {
                values.Add(item.Key, item.Value);
            }
            foreach (var revision in revisions)
            {
                var address = RecordAddress.From(revision.Target);
                if (revision.Deleted)
                {
                    pull.Deleted.Add(new(address, revision.Version.ToString("D")));
                }
                else
                {
                    pull.Records.Add(new(revision.Kind, address, values[revision.Target], revision.Version));
                }
            }
        }
        await transaction.CommitAsync(cancellationToken);
        return Results.Ok(pull);
    }

    private static async Task<IResult> WriteAsync(bool replacing, HttpContext http, KlasowniaDbContext db,
        DeviceSessions sessions, TimeProvider clock, ChangeNotifications changes, CancellationToken cancellationToken)
    {
        var request = http.Request;
        if (!request.HasJsonContentType())
        {
            return Results.StatusCode(StatusCodes.Status415UnsupportedMediaType);
        }
        if (request.ContentLength > UploadLimit)
        {
            return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        }
        using var buffer = new MemoryStream();
        var chunk = new byte[16384];
        while (await request.Body.ReadAsync(chunk, cancellationToken) is var length && length > 0)
        {
            if (buffer.Length + length > UploadLimit)
            {
                return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            }
            buffer.Write(chunk, 0, length);
        }
        var bytes = buffer.GetBuffer().AsMemory(0, (int)buffer.Length);
        var replacement = replacing ? JsonSerializer.Deserialize<Replacement>(bytes.Span, Strict)
            ?? throw new InvalidEditException() : null;
        var batch = replacement is null ? JsonSerializer.Deserialize<Batch>(bytes.Span, Strict)
            ?? throw new InvalidEditException() : Initial(replacement);
        if (batch.BatchId == Guid.Empty || batch.BatchId == batch.Generation)
        {
            throw new InvalidEditException();
        }
        var hash = Convert.ToHexString(SHA256.HashData(bytes.Span));
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var workspace = await CurrentAsync(db, sessions.Current, cancellationToken);
        if (workspace is null || batch.WorkspaceId != workspace.Id)
        {
            return Results.Unauthorized();
        }
        var receipts = db.Set<BatchReceipt>();
        var previous = await receipts.FindAsync([workspace.Id, batch.BatchId], cancellationToken);
        if (previous is not null && previous.Generation == workspace.Generation)
        {
            using var reader = db.ProtectRows(workspace);
            if (previous.ReadProof(reader).Hash != hash)
            {
                return Results.Conflict(new { code = "idReuse" });
            }
            return Results.Ok(new Receipt(workspace.Id, previous.Generation, batch.BatchId, previous.Cursor));
        }
        if (workspace.Generation != batch.Generation || previous is not null)
        {
            return Results.Conflict(new { code = "generation" });
        }
        if (workspace.Cursor == 0 && (!replacing || sessions.Current.IsPaired) ||
            replacement is not null && replacement.Cursor != workspace.Cursor)
        {
            throw new StaleEditException();
        }
        var revisions = db.Set<RecordRevision>();
        var scoped = revisions.Where(x => x.WorkspaceId == workspace.Id);
        var current = new Dictionary<Target, RecordRevision>();
        if (!replacing)
        {
            var owners = batch.Guards.Select(g => g?.Target).Concat(batch.Changes.Select(c => c?.Target))
                .Select(address => address?.Key().Id ?? throw new InvalidEditException()).Distinct().ToArray();
            current = await scoped.Where(x => owners.Contains(x.Owner)).ToDictionaryAsync(x => x.Target, cancellationToken);
        }
        var stamp = WriteStamp.Advance(workspace, clock);
        using var protector = db.ProtectRows(workspace, workspace.Cursor == 1);
        var groups = new Groups(db, protector);
        var games = new Games(db, protector);
        var cabinets = new Cabinets(db, protector);
        var merged = await MatchEdits.ReconcileAsync(batch, current, db, games, protector, cancellationToken);
        Guid? mergedVersion = merged.Count == 0 ? null : Guid.NewGuid();
        var edit = Validate(batch, replacing, current);
        if (replacing)
        {
            workspace.Generation = Guid.NewGuid();
            await cabinets.ClearAsync(workspace.Id, cancellationToken);
            await games.ClearAsync(workspace.Id, cancellationToken);
            await groups.ClearAsync(workspace.Id, cancellationToken);
            await scoped.ExecuteDeleteAsync(cancellationToken);
        }
        var totalBytes = await scoped.SumAsync(r => (long)r.ValueBytes, cancellationToken);
        var lengths = edit.Changes.ToDictionary(x => x.Key,
            x => x.Value.Value is { } value ? Encoding.UTF8.GetByteCount(value.GetRawText()) : 0);
        foreach (var (target, length) in lengths)
        {
            if (target.Kind == "game" && length > GameLimit)
            {
                return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            }
            totalBytes += length - (current.GetValueOrDefault(target)?.ValueBytes ?? 0);
        }
        if (totalBytes > UploadLimit)
        {
            return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        }
        await groups.ApplyAsync(edit, cancellationToken);
        await games.ApplyAsync(edit, cancellationToken);
        await cabinets.ApplyAsync(edit, cancellationToken);
        foreach (var (target, change) in edit.Changes)
        {
            if (!current.TryGetValue(target, out var revision))
            {
                revision = new()
                {
                    WorkspaceId = workspace.Id,
                    Kind = target.Kind,
                    Owner = target.Id,
                    Child = target.Child,
                    Audit = stamp.Created,
                };
                revisions.Add(revision);
            }
            revision.Cursor = workspace.Cursor;
            revision.Version = target.Kind == "game" && merged.ContainsKey(target.Id) ? mergedVersion!.Value : batch.BatchId;
            revision.Deleted = change.Value is null;
            revision.ValueBytes = lengths[target];
            revision.Audit = revision.Deleted ? stamp.Deleted(revision.Audit) : stamp.Updated(revision.Audit);
        }
        receipts.Add(new()
        {
            WorkspaceId = workspace.Id,
            BatchId = batch.BatchId,
            Generation = workspace.Generation,
            MergedVersion = mergedVersion,
            Cursor = workspace.Cursor,
            CommittedUtc = stamp.Utc,
            ProtectedHash = ProtectedJson.Seal(protector.For($"receipt:{batch.BatchId:D}"), "hash",
                new BatchReceipt.Proof(hash, merged)),
        });
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        changes.Committed(workspace.Id, sessions.Current.Id);
        return Results.Ok(new Receipt(workspace.Id, workspace.Generation, batch.BatchId, workspace.Cursor));
    }
}
