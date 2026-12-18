using System.Text.Json;
using Klasownia.Api.Sync;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classes;

internal static class ClassEndpoints
{
    internal static void MapClassEndpoints(this RouteGroupBuilder sync)
    {
        sync.MapPost("/classes/create", ClassHandler<ClassCommand.Create>("createClass")).RequireRateLimiting("sync-save");
        sync.MapPost("/classes/rename-pupil", ClassHandler<ClassCommand.RenamePupil>("renamePupil")).RequireRateLimiting("sync-save");
        sync.MapPost("/classes/delete", ClassHandler<ClassCommand.Delete>("deleteClass")).RequireRateLimiting("sync-save");
    }

    private static Delegate ClassHandler<T>(string operation) where T : ClassCommand =>
        CommandExecutor.Handler<ClassCommand>(operation, ClassCommand.Parse<T>, ApplyClassAsync);

    private static async Task<WriteStamp> ApplyClassAsync(ClassCommand input, KlasowniaDbContext db,
        Workspace workspace, TimeProvider clock, CancellationToken cancellationToken)
    {
        var writes = new ClassWrites(db, clock);
        switch (input)
        {
            case ClassCommand.Create create:
                using (var protector = db.ProtectRows(workspace))
                {
                    await CheckNewClassAsync(db, workspace, protector, create, cancellationToken);
                    var stamp = WriteStamp.Advance(workspace, clock);
                    writes.Create(workspace.Id, protector, stamp, create.ClassId, create.Position, create.Archived, create.Name,
                        create.SourceId, create.Extensions is { } extras ? JsonSerializer.Serialize(extras, SyncCommand.Json) : null,
                        create.Pupils.Select(p => (p.PupilId, p.Name, p.SourceId, ClassRows.Metadata(p.Temporary, p.Absent, p.Extensions))).ToArray());
                    return stamp;
                }
            case ClassCommand.RenamePupil rename:
                var pupil = await writes.MatchPupilAsync(workspace.Id, rename.ClassId, rename.PupilId,
                    rename.ExpectedRevision, cancellationToken) ?? throw new RevisionConflict();
                return writes.Rename(workspace, pupil, rename.Name);
            case ClassCommand.Delete delete:
                var roster = await writes.MatchRosterAsync(workspace, delete.ClassId, delete.ExpectedRevision,
                    delete.BaseCursor, cancellationToken) ?? throw new RevisionConflict();
                return writes.Delete(workspace, roster.Parent, roster.Pupils);
            default:
                throw new InvalidOperationException();
        }
    }

    private static async Task CheckNewClassAsync(KlasowniaDbContext db, Workspace workspace, RowProtector protector,
        ClassCommand.Create create, CancellationToken cancellationToken)
    {
        var classes = db.Classes.AsNoTracking().Where(c => c.WorkspaceId == workspace.Id);
        var pupils = db.ClassPupils.AsNoTracking().Where(p => p.WorkspaceId == workspace.Id);
        // Identity is scoped by workspace and row type. Include tombstones in the ID check,
        // and pass the entire roster as one SQLite parameter, not one parameter per pupil.
        var ids = create.Pupils.Select(p => p.PupilId).ToArray();
        if (await classes.AnyAsync(c => c.RowId == create.ClassId, cancellationToken) ||
            await pupils.AnyAsync(p => EF.Parameter(ids).Contains(p.RowId), cancellationToken))
        {
            throw new RevisionConflict();
        }
        var live = classes.Where(c => c.Audit.DeletedUtc == null);
        var last = await live.MaxAsync(c => c.Position, cancellationToken);
        if (create.Position != (long)(last ?? -1) + 1)
        {
            throw new RevisionConflict();
        }
        // Source IDs are not searchable. Only creation needs a uniqueness check.
        await foreach (var row in live.Select(c => new { c.RowId, c.SourceIdCipher })
            .AsAsyncEnumerable().WithCancellation(cancellationToken))
        {
            if (protector.ForClass(row.RowId).Read("source-id", row.SourceIdCipher!) == create.SourceId)
            {
                throw new RevisionConflict();
            }
        }
    }
}
