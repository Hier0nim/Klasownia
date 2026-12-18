using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classes;

/// <summary>Stage changes under the caller's SQLite write lock. The caller saves rows and receipt together.</summary>
internal sealed class ClassWrites(KlasowniaDbContext db, TimeProvider clock)
{
    /// <summary>Stage a new roster in input order. The caller owns validation, transaction and save.</summary>
    internal void Create(Guid workspaceId, RowProtector protector, WriteStamp stamp, Guid classId, int position, bool? archived,
        string name, string sourceId, string? metadata,
        IReadOnlyList<(Guid RowId, string Name, string SourceId, string? Metadata)> pupils)
    {
        if (classId == Guid.Empty || position < 0 || pupils.Any(p => p.RowId == Guid.Empty))
        {
            throw new ArgumentException("Expected stable row IDs and a nonnegative position.");
        }
        var parent = TeachingClass.Create(workspaceId, classId, position, archived, name, sourceId, metadata,
            protector, stamp);
        db.Classes.Add(parent);
        for (var i = 0; i < pupils.Count; i++)
        {
            var pupil = pupils[i];
            db.ClassPupils.Add(ClassPupil.Create(parent, pupil.RowId, i, pupil.Name, pupil.SourceId,
                pupil.Metadata, protector, stamp));
        }
    }

    /// <summary>Match the specific pupil revision, not the class or workspace head.</summary>
    internal Task<ClassPupil?> MatchPupilAsync(Guid workspaceId, Guid classId, Guid pupilId,
        long expectedRevision, CancellationToken cancellationToken) =>
        db.ClassPupils.SingleOrDefaultAsync(p => p.WorkspaceId == workspaceId &&
            p.ClassId == classId && p.RowId == pupilId && p.Revision == expectedRevision &&
            p.Audit.DeletedUtc == null && db.Classes.Any(c => c.WorkspaceId == workspaceId &&
                c.RowId == classId && c.Audit.DeletedUtc == null), cancellationToken);

    internal WriteStamp Rename(Workspace workspace, ClassPupil pupil, string name)
    {
        using var protector = db.ProtectRows(workspace);
        var stamp = WriteStamp.Advance(workspace, clock);
        pupil.Rename(name, protector, stamp);
        return stamp;
    }

    /// <summary>Only return a roster if no child changed after the confirmed workspace snapshot.</summary>
    internal async Task<(TeachingClass Parent, List<ClassPupil> Pupils)?> MatchRosterAsync(Workspace workspace,
        Guid classId, long expectedRevision, long confirmedCursor, CancellationToken cancellationToken)
    {
        var parent = await db.Classes.SingleOrDefaultAsync(c => c.WorkspaceId == workspace.Id &&
            c.RowId == classId && c.Revision == expectedRevision && c.Audit.DeletedUtc == null, cancellationToken);
        if (parent is null || confirmedCursor < expectedRevision || confirmedCursor > workspace.Cursor)
        {
            return null;
        }
        var pupils = await db.ClassPupils.Where(p => p.WorkspaceId == workspace.Id && p.ClassId == classId)
            .ToListAsync(cancellationToken);
        return pupils.Any(p => p.Revision > confirmedCursor) ? null : (parent, pupils);
    }

    internal WriteStamp Delete(Workspace workspace, TeachingClass parent, List<ClassPupil> pupils)
    {
        // A missing or unreadable envelope must not turn a recoverable roster into tombstones.
        using var protector = db.ProtectRows(workspace);
        _ = ClassRows.Read(parent, protector);
        foreach (var pupil in pupils.Where(p => p.Audit.DeletedUtc is null))
        {
            _ = ClassRows.Read(pupil, protector);
        }
        var stamp = WriteStamp.Advance(workspace, clock);
        parent.Delete(stamp);
        foreach (var pupil in pupils.Where(p => p.Audit.DeletedUtc is null))
        {
            pupil.Delete(stamp);
        }
        return stamp;
    }
}
