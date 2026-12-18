using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Teaching.TeachingWrite;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Lessons;

internal static class LessonWrites
{
    internal sealed record SwapLessons(LessonTool Tool, Guid LessonId, Guid OtherId, long OtherRevision);
    internal sealed record ArchiveLesson(LessonTool Tool, Guid LessonId, bool Archived);
    internal sealed record RenameLesson(LessonTool Tool, Guid LessonId, string Name);
    internal sealed record SelectLesson(LessonTool Tool, Guid LessonId, long LessonRevision, long PreviousRevision);
    internal sealed record AdvanceDraw(Guid LessonId, Draw Progress);

    internal static async Task SwapLessonsAsync(TeachingWrite write, SwapLessons input, CancellationToken token)
    {
        var first = Live(await write.LessonAsync(input.Tool, input.LessonId, token), write.ExpectedRevision);
        var other = Live(await write.LessonAsync(input.Tool, input.OtherId, token), input.OtherRevision);
        Match(first.Position.HasValue && other.Position.HasValue && first.RowId != other.RowId);
        (first.Position, other.Position) = (other.Position, first.Position);
        write.Change(first);
        write.Change(other);
    }

    internal static async Task ArchiveAsync(TeachingWrite write, ArchiveLesson input, CancellationToken token)
    {
        var lesson = Live(await write.LessonAsync(input.Tool, input.LessonId, token), write.ExpectedRevision);
        Match(lesson.Position.HasValue);
        write.Change(lesson);
        lesson.Archived = input.Archived;
    }

    internal static async Task RenameLessonAsync(TeachingWrite write, RenameLesson input, CancellationToken token)
    {
        var row = Live(await write.LessonAsync(input.Tool, input.LessonId, token), write.ExpectedRevision);
        Match(await write.Db.ToolSelections
            .AnyAsync(s => s.WorkspaceId == write.WorkspaceId && s.Tool == input.Tool && s.HasLibrary, token));
        row.NameCipher = write.ReplaceText(row, "name", row.NameCipher, input.Name);
    }

    internal static async Task SelectAsync(TeachingWrite write, SelectLesson input, CancellationToken token)
    {
        var selection = Live(await write.Db.ToolSelections.FindAsync([write.WorkspaceId, input.Tool], token), write.ExpectedRevision);
        Match(selection.HasLibrary && selection.LessonId != input.LessonId);
        var next = Live(await write.LessonAsync(input.Tool, input.LessonId, token), input.LessonRevision);
        var previous = Live(await write.LessonAsync(input.Tool, selection.LessonId!.Value, token), input.PreviousRevision);
        Match(next.Archived != true && next.Position.HasValue && previous.Position is null);
        var first = await write.Db.Lessons
            .Where(r => r.WorkspaceId == write.WorkspaceId && r.Tool == input.Tool && r.Audit.DeletedUtc == null)
            .MinAsync(l => l.Position, token);
        previous.Position = checked(first!.Value - 1);
        next.Position = null;
        selection.LessonId = next.RowId;
        write.Change(selection);
        write.Change(previous);
        write.Change(next);
    }

    internal static async Task DrawAsync(TeachingWrite write, AdvanceDraw input, CancellationToken token)
    {
        Check(input.Progress);
        Require(input.Progress.Extra is null);
        await write.LessonAsync(LessonTool.Losik, input.LessonId, token);
        var row = Live(await write.Db.DrawStates
            .FindAsync([write.WorkspaceId, LessonTool.Losik, input.LessonId], token), write.ExpectedRevision);
        var cells = write.Keys.For(row);
        _ = cells.Open<Draw>("progress", row.ProgressCipher!);
        write.Change(row);
        row.ProgressCipher = cells.Seal("progress", input.Progress);
    }
}
