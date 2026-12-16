using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classes;

/// <summary>Use a fresh context per operation. SQLite reserves the writer before checking any rows.</summary>
internal sealed class ClassWrites(KlasowniaDbContext db, TimeProvider clock)
{
    /// <summary>Store a new roster in input order. Source IDs need not be unique, even within a class.</summary>
    internal async Task CreateAsync(Guid workspaceId, Guid classId, int position, bool? archived,
        string name, string sourceId, string? metadata,
        IReadOnlyList<(Guid RowId, string Name, string SourceId, string? Metadata)> pupils,
        CancellationToken cancellationToken)
    {
        if (classId == Guid.Empty || position < 0 || pupils.Any(p => p.RowId == Guid.Empty))
        {
            throw new ArgumentException("Expected stable row IDs and a nonnegative position.");
        }
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var workspace = await WorkspaceAsync(workspaceId, cancellationToken);
        var firstWrite = workspace.Cursor == 0;
        var stamp = WriteStamp.Advance(workspace, clock);
        using var protector = db.ProtectRows(workspace, firstWrite);
        var parent = TeachingClass.Create(workspaceId, classId, position, archived, name, sourceId, metadata,
            protector, stamp);
        db.Classes.Add(parent);
        for (var i = 0; i < pupils.Count; i++)
        {
            var pupil = pupils[i];
            db.ClassPupils.Add(ClassPupil.Create(parent, pupil.RowId, i, pupil.Name, pupil.SourceId,
                pupil.Metadata, protector, stamp));
        }
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    /// <summary>Return false without advancing the cursor if the pupil changed or its parent is gone.</summary>
    internal async Task<bool> RenamePupilAsync(Guid workspaceId, Guid classId, Guid pupilId,
        long expectedRevision, string name, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var workspace = await WorkspaceAsync(workspaceId, cancellationToken);
        var pupil = await db.ClassPupils.SingleOrDefaultAsync(p => p.WorkspaceId == workspaceId &&
            p.ClassId == classId && p.RowId == pupilId && p.Revision == expectedRevision &&
            p.Audit.DeletedUtc == null && db.Classes.Any(c => c.WorkspaceId == workspaceId &&
                c.RowId == classId && c.Audit.DeletedUtc == null), cancellationToken);
        if (pupil is null)
        {
            return false;
        }
        using var protector = db.ProtectRows(workspace);
        pupil.Rename(name, protector, WriteStamp.Advance(workspace, clock));
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return true;
    }

    /// <summary>Clear the roster only if no child changed after the confirmed workspace snapshot.</summary>
    internal async Task<bool> DeleteAsync(Guid workspaceId, Guid classId, long expectedRevision,
        long confirmedCursor, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var workspace = await WorkspaceAsync(workspaceId, cancellationToken);
        var parent = await db.Classes.SingleOrDefaultAsync(c => c.WorkspaceId == workspaceId &&
            c.RowId == classId && c.Revision == expectedRevision && c.Audit.DeletedUtc == null, cancellationToken);
        if (parent is null || confirmedCursor < expectedRevision || confirmedCursor > workspace.Cursor)
        {
            return false;
        }
        var pupils = await db.ClassPupils.Where(p => p.WorkspaceId == workspaceId && p.ClassId == classId)
            .ToListAsync(cancellationToken);
        if (pupils.Any(p => p.Revision > confirmedCursor))
        {
            return false;
        }
        // A missing or unreadable envelope must not turn a recoverable roster into tombstones.
        using var protector = db.ProtectRows(workspace);
        var stamp = WriteStamp.Advance(workspace, clock);
        parent.Delete(stamp);
        foreach (var pupil in pupils.Where(p => p.Audit.DeletedUtc is null))
        {
            pupil.Delete(stamp);
        }
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return true;
    }

    private Task<Workspace> WorkspaceAsync(Guid id, CancellationToken cancellationToken)
    {
        if (db.ChangeTracker.Entries().Any())
        {
            throw new InvalidOperationException("Class writes require a fresh context.");
        }
        return db.Workspaces.SingleAsync(w => w.Id == id, cancellationToken);
    }
}
