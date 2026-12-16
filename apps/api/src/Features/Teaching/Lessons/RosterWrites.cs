using System.Text.Json;
using Klasownia.Api.Classes;
using Klasownia.Api.Sync;
using Klasownia.Api.Teaching.Transfer;
using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Teaching.TeachingWrite;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Lessons;

internal static class RosterWrites
{
    internal sealed record RenameParticipant(LessonTool Tool, Guid LessonId, Guid ParticipantId, string Name);
    internal sealed record SetAttendance(LessonTool Tool, Guid LessonId, Guid ParticipantId, bool Absent);

    internal static async Task RenameParticipantAsync(TeachingWrite write, RenameParticipant input, CancellationToken token)
    {
        Require(!string.IsNullOrWhiteSpace(input.Name) && !input.Name.AsSpan().ContainsAny('\n', '\r'));
        await write.LessonAsync(input.Tool, input.LessonId, token);
        var row = Live(await write.Db.LessonParticipants
            .FindAsync([write.WorkspaceId, input.Tool, input.LessonId, input.ParticipantId], token), write.ExpectedRevision);
        row.NameCipher = write.ReplaceText(row, "name", row.NameCipher, input.Name);
    }

    /// <summary>ExpectedRevision identifies the participant. Only the lesson owns the exclusion list.</summary>
    internal static async Task AttendanceAsync(TeachingWrite write, SetAttendance input, CancellationToken token)
    {
        var lesson = await write.LessonAsync(input.Tool, input.LessonId, token);
        Match(lesson.Revision <= write.BaseCursor && lesson.ExcludedCipher is not null);
        var row = Live(await write.Db.LessonParticipants
            .FindAsync([write.WorkspaceId, input.Tool, input.LessonId, input.ParticipantId], token), write.ExpectedRevision);
        var fields = write.Keys.For(row);
        Match(!fields.Open<Attendance>("attendance", row.AttendanceCipher!).Ambiguous);
        var source = fields.Read("source-id", row.SourceIdCipher!);
        var cells = write.Keys.For(lesson);
        var excluded = cells.Open<string[]>("excluded", lesson.ExcludedCipher!);
        if (input.Tool == LessonTool.Sklady)
        {
            await RequireUnassignedAsync(write, lesson, token);
        }
        var state = input.Tool == LessonTool.Losik
            ? Live(await write.Db.DrawStates.FindAsync([write.WorkspaceId, input.Tool, input.LessonId], token)) : null;
        Match(state is null || state.Revision <= write.BaseCursor);
        if (excluded.Contains(source) == input.Absent)
        {
            return;
        }
        var next = input.Absent ? [.. excluded, source] : excluded.Where(item => item != source).ToArray();
        lesson.ExcludedCipher = cells.Seal("excluded", next);
        write.Change(lesson);
        if (state is null)
        {
            return;
        }
        var drawFields = write.Keys.For(state);
        var draw = drawFields.Open<Draw>("progress", state.ProgressCipher!);
        // Only this ID changed eligibility. Keep served turns and leave an untouched queue empty.
        var queue = draw.Queue;
        if (input.Absent)
        {
            queue = queue.Where(item => item != source).ToArray();
        }
        else if ((queue.Length != 0 || draw.Served.Length != 0) && !queue.Contains(source) && !draw.Served.Contains(source))
        {
            queue = [.. queue, source];
        }
        var current = input.Absent && draw.Current == source ? "" : draw.Current;
        if (current != draw.Current || queue.Length != draw.Queue.Length)
        {
            state.ProgressCipher = drawFields.Seal("progress", draw with { Queue = queue, Current = current });
        }
        // A pending draw based on the old eligible roster is stale even when the queue stayed empty.
        write.Change(state);
    }

    private static async Task RequireUnassignedAsync(TeachingWrite write, Lesson lesson, CancellationToken token)
    {
        Match(!await write.Db.Teams
            .AnyAsync(t => t.WorkspaceId == write.WorkspaceId && t.Tool == lesson.Tool && t.LessonId == lesson.RowId &&
            t.Audit.DeletedUtc == null, token));
        if (lesson.Tool == LessonTool.Sklady)
        {
            Match(!await write.Db.TeamPins
                .AnyAsync(p => p.WorkspaceId == write.WorkspaceId && p.Tool == lesson.Tool && p.LessonId == lesson.RowId &&
                p.Audit.DeletedUtc == null, token));
        }
    }

    /// <summary>Only new participants need IDs, in refreshed roster order.</summary>
    internal sealed record RefreshRoster(LessonTool Tool, Guid LessonId, Guid ClassId, long ClassRevision, Guid[] AddedParticipantIds);

    /// <summary>Refresh by protected source ID, not display name. Refuse ambiguous copies and populated team plans.</summary>
    internal static async Task RefreshRosterAsync(TeachingWrite write, RefreshRoster input, CancellationToken token)
    {
        var lesson = Live(await write.LessonAsync(input.Tool, input.LessonId, token), write.ExpectedRevision);
        var roster = TeachingSnapshot.Read(lesson, write.Keys).Roster ?? throw new RevisionConflict();
        var parent = await write.Db.Classes.SingleOrDefaultAsync(c => c.WorkspaceId == write.WorkspaceId && c.RowId == input.ClassId &&
            c.Audit.DeletedUtc == null && c.Archived != true && c.Revision == input.ClassRevision, token) ?? throw new RevisionConflict();
        var source = ClassRows.Read(parent, write.Keys);
        Match(source.SourceId == roster.ClassId && lesson.Revision <= write.BaseCursor && parent.Revision <= write.BaseCursor);
        await RequireUnassignedAsync(write, lesson, token);
        if (input.Tool == LessonTool.Gramy)
        {
            Match(await write.Db.Schedules
                .AnyAsync(s => s.WorkspaceId == write.WorkspaceId && s.Tool == input.Tool && s.LessonId == input.LessonId &&
                s.Audit.DeletedUtc == null && s.Stage == "setup", token));
        }
        var pupils = await write.Db.ClassPupils.AsNoTracking()
            .Where(p => p.WorkspaceId == write.WorkspaceId && p.ClassId == input.ClassId)
            .OrderBy(p => p.Position).ToListAsync(token);
        var existing = await write.Db.LessonParticipants
            .Where(p => p.WorkspaceId == write.WorkspaceId && p.Tool == input.Tool && p.LessonId == input.LessonId)
            .OrderBy(p => p.Position).ToListAsync(token);
        Match(pupils.All(p => p.Revision <= write.BaseCursor) && existing.All(p => p.Revision <= write.BaseCursor));
        var bySource = new Dictionary<string, (LessonParticipant Row, Student Value)>();
        foreach (var row in existing.Where(p => p.Audit.DeletedUtc == null))
        {
            var value = TeachingSnapshot.ReadStudent(write.Keys.For(row), row.SourceIdCipher, row.NameCipher,
                row.AttendanceCipher, row.ExtensionsCipher);
            Match(bySource.TryAdd(value.Id, (row, value)));
        }
        var eligibleBefore = input.Tool == LessonTool.Losik
            ? bySource.Keys.Except(roster.Excluded).ToHashSet()
            : null;
        var saved = pupils.Where(p => p.Audit.DeletedUtc == null).Select(p => ClassRows.Read(p, write.Keys)).Select(p =>
            new Student(p.SourceId, p.Name, p.Temporary, p.Absent)
            {
                Extra = p.Extensions?.Deserialize<Dictionary<string, JsonElement>>(Json),
            }).ToList();
        var ids = saved.Select(p => p.Id).ToHashSet(StringComparer.Ordinal);
        Match(ids.Count == saved.Count);
        saved.AddRange(bySource.Values
            .Where(item => item.Value.Temporary == true && ids.Add(item.Value.Id)).Select(item => item.Value));
        CheckIds(input.AddedParticipantIds, saved.Count(p => !bySource.ContainsKey(p.Id)));
        Match(!existing.Select(p => p.RowId).Intersect(input.AddedParticipantIds).Any());
        var nextId = 0;
        for (var i = 0; i < saved.Count; i++)
        {
            var value = saved[i];
            if (bySource.Remove(value.Id, out var item))
            {
                var changed = !JsonElement.DeepEquals(JsonSerializer.SerializeToElement(value, Json),
                    JsonSerializer.SerializeToElement(item.Value, Json));
                if (changed || item.Row.Position != i)
                {
                    item.Row.Position = i;
                    write.Change(item.Row);
                    if (changed)
                    {
                        Store(item.Row, value);
                    }
                }
            }
            else
            {
                var added = new LessonParticipant
                {
                    WorkspaceId = write.WorkspaceId,
                    Tool = input.Tool,
                    LessonId = input.LessonId,
                    RowId = input.AddedParticipantIds[nextId++],
                    Position = i,
                    Revision = write.Stamp.Revision,
                    Audit = write.Stamp.Created,
                };
                Store(added, value);
                write.Db.LessonParticipants.Add(added);
            }
        }
        foreach (var (row, _) in bySource.Values)
        {
            row.Position = null;
            row.SourceIdCipher = row.NameCipher = row.AttendanceCipher = row.ExtensionsCipher = null;
            write.Remove(row);
        }
        var excluded = roster.Excluded.Where(ids.Contains).ToArray();
        if (source.Name != roster.Label || excluded.Length != roster.Excluded.Length)
        {
            var cells = write.Keys.For(lesson);
            write.Change(lesson);
            lesson.LabelCipher = cells.Protect("label", source.Name);
            lesson.ExcludedCipher = cells.Seal("excluded", excluded);
        }
        if (input.Tool == LessonTool.Losik)
        {
            var state = Live(await write.Db.DrawStates.FindAsync([write.WorkspaceId, input.Tool, input.LessonId], token));
            Match(state.Revision <= write.BaseCursor);
            var fields = write.Keys.For(state);
            var draw = fields.Open<Draw>("progress", state.ProgressCipher!);
            var present = saved.Select(p => p.Id).Except(excluded).ToHashSet();
            var waiting = draw.Queue.Where(present.Contains).ToArray();
            var queue = draw.Queue.Length + draw.Served.Length == 0 ? [] :
                waiting.Concat(present.Except(waiting).Except(draw.Served)).ToArray();
            var current = present.Contains(draw.Current) ? draw.Current : "";
            if (current != draw.Current || !queue.SequenceEqual(draw.Queue))
            {
                var next = draw with { Queue = queue, Current = current };
                state.ProgressCipher = fields.Seal("progress", next);
                write.Change(state);
            }
            else if (!present.SetEquals(eligibleBefore!))
            {
                // A draw based on the previous roster is stale even when both queues are empty.
                write.Change(state);
            }
        }

        void Store(LessonParticipant row, Student value) =>
            (row.SourceIdCipher, row.NameCipher,
                row.AttendanceCipher, row.ExtensionsCipher) = ImportRows.StudentCells(value, write.Keys.For(row));
    }
}
