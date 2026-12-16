using System.Globalization;
using Klasownia.Api.Teaching.Lessons;
using Klasownia.Api.Teaching.Teams;
using Klasownia.Api.Teaching.Transfer;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Games;

internal sealed class GameImport(ImportRows rows)
{
    internal void ImportGame(Lesson lesson, Game game, LessonImport.LessonIds? ids)
    {
        Check(game);
        var teams = new TeamImport(rows).ImportTeams(lesson, game.Teams, ids?.Teams);
        var schedule = new Schedule
        {
            WorkspaceId = rows.WorkspaceId,
            Tool = lesson.Tool,
            LessonId = lesson.RowId,
            RowId = ids?.ScheduleId ?? Guid.NewGuid(),
            Courts = game.Courts,
            Duration = game.Duration,
            Minutes = game.Minutes,
            Change = game.Change,
            Score = game.Score,
            Stage = game.Stage,
            HasCourtChoices = game.CourtChoices is not null,
        };
        schedule.ExtensionsCipher = rows.Keys.For(schedule).Extras(game);
        var matches = new Guid[game.Matches.Length];
        for (var i = 0; i < game.Matches.Length; i++)
        {
            var item = game.Matches[i];
            var row = rows.Add(new GameMatch
            {
                WorkspaceId = rows.WorkspaceId,
                Tool = lesson.Tool,
                LessonId = lesson.RowId,
                ScheduleId = schedule.RowId,
                RowId = ids?.Matches![i] ?? Guid.NewGuid(),
                Position = i,
                TeamAId = teams[item.A],
                TeamBId = teams[item.B],
                Slot = item.Slot,
                Court = item.Court,
                Started = item.Started,
                Done = item.Done,
                ResumeOnSession = item.ResumeOnSession,
                Seconds = item.Clock.Seconds,
                Left = item.Clock.Left,
                Ends = item.Clock.Ends,
            });
            var cells = rows.Keys.For(row);
            row.ScoreCipher = cells.Seal("score", item.Score);
            row.LineupCipher = item.Teams is null ? null : cells.Seal("lineup", item.Teams);
            row.ClockExtensionsCipher = cells.Extras(item.Clock, "clock-extensions");
            row.ExtensionsCipher = cells.Extras(item);
            matches[i] = row.RowId;
        }
        foreach (var (key, index) in game.CourtChoices ?? [])
        {
            Require(int.TryParse(key, NumberStyles.None, CultureInfo.InvariantCulture, out var court) &&
                court.ToString(CultureInfo.InvariantCulture) == key && court >= 1 && court <= game.Courts && index >= 0 && index < matches.Length);
            rows.Add(new CourtChoice
            {
                WorkspaceId = rows.WorkspaceId,
                Tool = lesson.Tool,
                LessonId = lesson.RowId,
                ScheduleId = schedule.RowId,
                Court = court,
                MatchId = matches[index],
            });
        }
        rows.Add(schedule);
    }
}
