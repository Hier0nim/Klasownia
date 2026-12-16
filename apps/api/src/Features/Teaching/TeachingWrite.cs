using Klasownia.Api.Sync;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching;

/// <summary>One typed operation inside the caller's immediate transaction. Only affected rows receive the stamp.</summary>
internal sealed record TeachingWrite(KlasowniaDbContext Db, Guid WorkspaceId, RowProtector Keys, WriteStamp Stamp,
    long ExpectedRevision, long BaseCursor)
{
    internal static void Match(bool valid)
    {
        if (!valid)
        {
            throw new RevisionConflict();
        }
    }

    internal static T Live<T>(T? row, long? revision = null) where T : class, ITeachingRow =>
        row is not null && row.Audit.DeletedUtc is null && (revision is null || revision == row.Revision) ? row : throw new RevisionConflict();

    internal void Change(ITeachingRow row)
    {
        row.Audit = Stamp.Updated(row.Audit);
        row.Revision = Stamp.Revision;
    }

    internal void Remove(ITeachingRow row)
    {
        row.Revision = Stamp.Revision;
        row.Audit = Stamp.Deleted(row.Audit);
    }

    internal async Task<Lesson> LessonAsync(LessonTool tool, Guid lessonId, CancellationToken token)
    {
        Require(tool != LessonTool.Source);
        return Live(await Db.Lessons.FindAsync([WorkspaceId, tool, lessonId], token));
    }

    internal byte[] ReplaceText(ITeachingRow row, string purpose, byte[]? current, string value)
    {
        var cells = Keys.For(row);
        _ = cells.Read(purpose, current!);
        Change(row);
        return cells.Protect(purpose, value);
    }
}
