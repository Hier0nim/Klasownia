using Klasownia.Api.Teaching.Transfer;
using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Teaching.TeachingWrite;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Lessons;

internal static class LibraryWrites
{
    internal sealed record CreateLesson<T>(Guid LessonId, Activity<T> Lesson, LessonImport.LessonIds Ids);
    internal sealed record CopyDivision(Guid LessonId, Guid CopyId, string SourceId, string Name, LessonImport.LessonIds Ids);
    internal sealed record DeleteLesson(LessonTool Tool, Guid LessonId);

    internal static Task CreateLessonAsync<T>(TeachingWrite write, LessonTool tool, CreateLesson<T> input, CancellationToken token)
    {
        Match(write.ExpectedRevision == 0);
        return AppendAsync(write, tool, input.LessonId, input.Lesson, input.Ids, token);
    }

    private static async Task AppendAsync<T>(TeachingWrite write, LessonTool tool, Guid lessonId,
        Activity<T> value, LessonImport.LessonIds ids, CancellationToken token)
    {
        Require(lessonId != Guid.Empty && value.Extra?.ContainsKey("theme") != true && value.Extra?.ContainsKey("preferences") != true);
        Id(value.Id);
        var lessons = write.Db.Lessons.Where(r => r.WorkspaceId == write.WorkspaceId && r.Tool == tool);
        Match(!await lessons.AnyAsync(r => r.RowId == lessonId, token));
        var selection = Live(await write.Db.ToolSelections.FindAsync([write.WorkspaceId, tool], token));
        int? last = null;
        var live = lessons.AsNoTracking().Where(r => r.Audit.DeletedUtc == null)
            .Select(r => new Lesson
            {
                WorkspaceId = write.WorkspaceId,
                Tool = tool,
                RowId = r.RowId,
                Position = r.Position,
                SourceIdCipher = r.SourceIdCipher,
            });
        await foreach (var row in live.AsAsyncEnumerable().WithCancellation(token))
        {
            var sourceId = write.Keys.For(row).Read("source-id", row.SourceIdCipher!);
            Match(sourceId != value.Id);
            if (row.Position is { } position)
            {
                last = Math.Max(last ?? position, position);
            }
        }
        if (!selection.HasLibrary)
        {
            Match(selection.Revision <= write.BaseCursor);
            var layout = Live(await write.Db.TeachingLayouts.FindAsync([write.WorkspaceId], token));
            if (!layout.HasActivities)
            {
                Match(layout.Revision <= write.BaseCursor);
                layout.HasActivities = true;
                write.Change(layout);
            }
            selection.HasLibrary = true;
            write.Change(selection);
        }
        var rows = new ImportRows(write.Db, write.WorkspaceId, write.Keys, write.Stamp);
        new LessonImport(rows).AddLesson(tool, value, checked((last ?? -1) + 1), lessonId, ids);
    }

    internal static async Task CopyDivisionAsync(TeachingWrite write, CopyDivision input, CancellationToken token)
    {
        const LessonTool tool = LessonTool.Sklady;
        var lesson = Live(await write.LessonAsync(tool, input.LessonId, token), write.ExpectedRevision);
        var header = TeachingSnapshot.Read(lesson, write.Keys);
        var division = Live(await write.Db.Divisions.FindAsync([write.WorkspaceId, tool, input.LessonId], token));
        Match(division.Revision <= write.BaseCursor);
        var participants = await ConfirmedAsync(write.Db.LessonParticipants
            .Where(p => p.WorkspaceId == write.WorkspaceId && p.Tool == tool && p.LessonId == input.LessonId)
            .OrderBy(p => p.Position));
        var teams = await ConfirmedAsync(write.Db.Teams
            .Where(t => t.WorkspaceId == write.WorkspaceId && t.Tool == tool && t.LessonId == input.LessonId)
            .OrderBy(t => t.Position));
        var members = await ConfirmedAsync(write.Db.TeamMembers
            .Where(m => m.WorkspaceId == write.WorkspaceId && m.Tool == tool && m.LessonId == input.LessonId)
            .OrderBy(m => m.Position));
        var pins = await ConfirmedAsync(write.Db.TeamPins
            .Where(p => p.WorkspaceId == write.WorkspaceId && p.Tool == tool && p.LessonId == input.LessonId)
            .OrderBy(p => p.Position));
        var roster = header.Roster is null ? null : header.Roster with
        {
            Students = participants.Select(r => TeachingSnapshot.ReadStudent(write.Keys.For(r), r.SourceIdCipher, r.NameCipher,
                r.AttendanceCipher, r.ExtensionsCipher)).ToArray(),
        };
        var byTeam = members.ToLookup(r => r.TeamId);
        var sides = teams.Select(t => new Side(write.Keys.For(t).Read("name", t.NameCipher!), byTeam[t.RowId].Select(r =>
            TeachingSnapshot.ReadStudent(write.Keys.For(r), r.SourceIdCipher, r.NameCipher, r.AttendanceCipher, r.ExtensionsCipher)).ToArray(),
            t.Color)
        { Extra = write.Keys.For(t).Extras(t.ExtensionsCipher) }).ToArray();
        var groups = new Groups(division.BySize!.Value ? "size" : "count", division.Count!.Value, division.Size!.Value,
            sides, pins.Select(p => write.Keys.For(p).Read("source-id", p.SourceIdCipher!)).ToArray())
        { Extra = write.Keys.For(division).Extras(division.ExtensionsCipher) };
        await AppendAsync(write, tool, input.CopyId, new Activity<Groups>(input.SourceId, input.Name, groups, roster, header.Archived)
        { Extra = header.Extensions }, input.Ids, token);

        // A removal invalidates the confirmed source just as an edit does. Never project its cleared fields.
        async Task<List<T>> ConfirmedAsync<T>(IQueryable<T> query) where T : class, ITeachingRow
        {
            Match(!await query.AnyAsync(r => r.Revision > write.BaseCursor, token));
            return await query.AsNoTracking().Where(r => r.Audit.DeletedUtc == null).ToListAsync(token);
        }
    }

    internal static async Task DeleteLessonAsync(TeachingWrite write, DeleteLesson input, CancellationToken token)
    {
        var (tool, lessonId) = input;
        var lesson = Live(await write.LessonAsync(tool, lessonId, token), write.ExpectedRevision);
        Match(lesson.Revision <= write.BaseCursor && lesson.Position.HasValue &&
            await write.Db.ToolSelections
                .AnyAsync(s => s.WorkspaceId == write.WorkspaceId && s.Tool == tool && s.LessonId != lessonId, token));
        _ = TeachingSnapshot.Read(lesson, write.Keys);
        foreach (var row in await write.Db.LessonParticipants
            .Where(r => r.WorkspaceId == write.WorkspaceId && r.Tool == tool && r.LessonId == lessonId).ToListAsync(token))
        {
            if (Retire(row))
            {
                _ = TeachingSnapshot.ReadStudent(write.Keys.For(row), row.SourceIdCipher, row.NameCipher,
                    row.AttendanceCipher, row.ExtensionsCipher);
                row.Position = null;
                row.SourceIdCipher = row.NameCipher = row.AttendanceCipher = row.ExtensionsCipher = null;
            }
        }
        if (tool == LessonTool.Losik)
        {
            var draw = Live(await write.Db.DrawStates.FindAsync([write.WorkspaceId, tool, lessonId], token));
            _ = write.Keys.For(draw).Open<Draw>("progress", draw.ProgressCipher!);
            _ = write.Keys.For(draw).Extras(draw.ExtensionsCipher);
            Retire(draw);
            draw.ProgressCipher = draw.ExtensionsCipher = null;
        }
        if (tool == LessonTool.Sklady)
        {
            var division = Live(await write.Db.Divisions.FindAsync([write.WorkspaceId, tool, lessonId], token));
            _ = write.Keys.For(division).Extras(division.ExtensionsCipher);
            Retire(division);
            division.BySize = null;
            division.Count = division.Size = null;
            division.ExtensionsCipher = null;
            foreach (var pin in await write.Db.TeamPins
                .Where(r => r.WorkspaceId == write.WorkspaceId && r.Tool == tool && r.LessonId == lessonId).ToListAsync(token))
            {
                if (Retire(pin))
                {
                    _ = write.Keys.For(pin).Read("source-id", pin.SourceIdCipher!);
                    pin.SourceIdCipher = null;
                    pin.Position = null;
                }
            }
        }
        if (tool == LessonTool.Gramy)
        {
            foreach (var choice in await write.Db.CourtChoices
                .Where(r => r.WorkspaceId == write.WorkspaceId && r.Tool == tool && r.LessonId == lessonId).ToListAsync(token))
            {
                if (Retire(choice))
                {
                    choice.MatchId = null;
                }
            }
            foreach (var game in await write.Db.GameMatches
                .Where(r => r.WorkspaceId == write.WorkspaceId && r.Tool == tool && r.LessonId == lessonId).ToListAsync(token))
            {
                if (Retire(game))
                {
                    _ = TeachingSnapshot.Read(game, write.Keys);
                    game.Position = game.Court = null;
                    game.TeamAId = game.TeamBId = null;
                    game.Slot = game.Seconds = game.Left = game.Ends = null;
                    game.Started = game.Done = game.ResumeOnSession = null;
                    game.ScoreCipher = game.LineupCipher = game.ExtensionsCipher = game.ClockExtensionsCipher = null;
                }
            }
            var schedule = await write.Db.Schedules
                .SingleAsync(r => r.WorkspaceId == write.WorkspaceId && r.Tool == tool && r.LessonId == lessonId && r.Audit.DeletedUtc == null, token);
            _ = write.Keys.For(schedule).Extras(schedule.ExtensionsCipher);
            Retire(schedule);
            schedule.Courts = schedule.Duration = schedule.Minutes = schedule.Change = null;
            schedule.Stage = null;
            schedule.Score = null;
            schedule.HasCourtChoices = false;
            schedule.ExtensionsCipher = null;
        }
        foreach (var team in await write.Db.Teams
            .Where(r => r.WorkspaceId == write.WorkspaceId && r.Tool == tool && r.LessonId == lessonId).ToListAsync(token))
        {
            if (Retire(team))
            {
                _ = write.Keys.For(team).Read("name", team.NameCipher!);
                _ = write.Keys.For(team).Extras(team.ExtensionsCipher);
                team.NameCipher = team.ExtensionsCipher = null;
                team.Position = null;
                team.Color = null;
            }
        }
        foreach (var member in await write.Db.TeamMembers
            .Where(r => r.WorkspaceId == write.WorkspaceId && r.Tool == tool && r.LessonId == lessonId).ToListAsync(token))
        {
            if (Retire(member))
            {
                _ = TeachingSnapshot.ReadStudent(write.Keys.For(member), member.SourceIdCipher, member.NameCipher,
                    member.AttendanceCipher, member.ExtensionsCipher);
                member.Position = null;
                member.NameCipher = member.SourceIdCipher = member.AttendanceCipher = member.ExtensionsCipher = null;
            }
        }
        lesson.Position = null;
        lesson.Archived = null;
        lesson.SourceIdCipher = lesson.NameCipher = lesson.ClassSourceCipher = lesson.LabelCipher = null;
        lesson.ExcludedCipher = lesson.RosterExtensionsCipher = lesson.ExtensionsCipher = null;
        write.Remove(lesson);

        bool Retire(ITeachingRow row)
        {
            Match(row.Revision <= write.BaseCursor);
            if (row.Audit.DeletedUtc.HasValue)
            {
                return false;
            }
            write.Remove(row);
            return true;
        }
    }
}
