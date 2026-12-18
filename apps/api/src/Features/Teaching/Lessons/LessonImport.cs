using System.Text.Json;
using Klasownia.Api.Teaching.Games;
using Klasownia.Api.Teaching.Teams;
using Klasownia.Api.Teaching.Transfer;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Lessons;

internal sealed class LessonImport(ImportRows rows)
{
    /// <summary>Technical IDs follow roster, team, member, pin and match order, never external IDs.</summary>
    internal sealed record LessonIds(Guid[] Participants, TeamIds[]? Teams = null, Guid[]? Pins = null,
        Guid? ScheduleId = null, Guid[]? Matches = null);
    internal sealed record TeamIds(Guid TeamId, Guid[] Members);

    internal Lesson ImportLesson(LessonTool tool, byte[] bytes, int? position, string sourceId, bool implicitLibrary)
    {
        return tool switch
        {
            LessonTool.Losik => Import(Decode<Activity<Draw>>(bytes)),
            LessonTool.Sklady => Import(Decode<Activity<Groups>>(bytes)),
            LessonTool.Gramy => Import(Decode<Activity<Game>>(bytes)),
            _ => throw new JsonException(),
        };

        Lesson Import<T>(Activity<T> input)
        {
            Require(input.Id == sourceId && (!implicitLibrary || input.Name.Length == 0));
            return AddLesson(tool, input, position, Guid.NewGuid(), null);
        }
    }

    internal Lesson AddLesson<T>(LessonTool tool, Activity<T> input, int? position, Guid lessonId, LessonIds? ids)
    {
        Id(input.Id);
        if (ids is not null)
        {
            CheckIds(ids.Participants, input.Roster?.Students.Length ?? 0);
            CheckIds(ids.Pins ?? [], input.Data is Groups groups ? groups.Locked.Length : 0);
            CheckIds(ids.Matches ?? [], input.Data is Game game ? game.Matches.Length : 0);
            Require(ids.ScheduleId != Guid.Empty && ids.ScheduleId.HasValue == (input.Data is Game));
            var teams = ids.Teams ?? [];
            Require(teams.All(team => team is not null));
            CheckIds(teams.Select(team => team.TeamId).ToArray(), input.Data switch
            {
                Groups g => g.Teams.Length,
                Game g => g.Teams.Length,
                _ => 0,
            });
        }
        var row = rows.Add(new Lesson { WorkspaceId = rows.WorkspaceId, Tool = tool, RowId = lessonId, Position = position });
        var fields = rows.Keys.For(row);
        row.SourceIdCipher = fields.Protect("source-id", input.Id);
        row.NameCipher = fields.Protect("name", input.Name);
        row.Archived = input.Archived;
        row.ExtensionsCipher = fields.Extras(input);
        if (input.Roster is { } roster)
        {
            ImportRoster(row, roster, ids?.Participants);
        }
        switch (input.Data)
        {
            case Draw draw:
                Check(draw);
                var state = rows.Add(new DrawState { WorkspaceId = rows.WorkspaceId, Tool = tool, LessonId = row.RowId });
                var cells = rows.Keys.For(state);
                state.ProgressCipher = cells.Seal("progress", draw with { Extra = null });
                state.ExtensionsCipher = cells.Extras(draw);
                break;
            case Groups groups:
                new TeamImport(rows).ImportDivision(row, groups, ids);
                break;
            case Game game:
                new GameImport(rows).ImportGame(row, game, ids);
                break;
            default:
                throw new JsonException();
        }
        return row;
    }

    internal void ImportRoster(Lesson lesson, Roster roster, Guid[]? ids = null)
    {
        var fields = rows.Keys.For(lesson);
        lesson.ClassSourceCipher = fields.Protect("class-source", roster.ClassId);
        lesson.LabelCipher = fields.Protect("label", roster.Label);
        foreach (var id in roster.Excluded)
        {
            Id(id);
        }
        lesson.ExcludedCipher = fields.Seal("excluded", roster.Excluded);
        lesson.RosterExtensionsCipher = fields.Extras(roster, "roster-extensions");
        // The browser refuses attendance on a roster with duplicate external IDs.
        var ambiguous = roster.Students.DistinctBy(s => s?.Id).Count() != roster.Students.Length;
        for (var i = 0; i < roster.Students.Length; i++)
        {
            var student = roster.Students[i];
            var row = rows.Add(new LessonParticipant
            {
                WorkspaceId = rows.WorkspaceId,
                Tool = lesson.Tool,
                LessonId = lesson.RowId,
                RowId = ids?[i] ?? Guid.NewGuid(),
                Position = i,
            });
            (row.SourceIdCipher, row.NameCipher, row.AttendanceCipher, row.ExtensionsCipher) =
                ImportRows.StudentCells(student, rows.Keys.For(row), ambiguous);
        }
    }
}
