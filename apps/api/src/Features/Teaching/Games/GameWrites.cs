using Klasownia.Api.Sync;
using Klasownia.Api.Teaching.Lessons;
using Klasownia.Api.Teaching.Teams;
using Klasownia.Api.Teaching.Transfer;
using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Teaching.TeachingWrite;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Games;

internal static class GameWrites
{
    internal sealed record QuickTeam(Guid TeamId, string Name, long Color);
    internal sealed record QuickMatch(Guid LessonId, Guid ScheduleId, QuickTeam[] Teams);
    internal sealed record AdjustScore(Guid LessonId, Guid ScheduleId, Guid MatchId, int Side, int Delta);
    internal sealed record StartMatch(Guid LessonId, Guid ScheduleId, Guid MatchId, int Court);
    internal sealed record FinishMatch(Guid LessonId, Guid ScheduleId, Guid MatchId);

    internal static async Task QuickMatchAsync(TeachingWrite write, QuickMatch input, CancellationToken token)
    {
        const LessonTool tool = LessonTool.Gramy;
        Require(input.Teams is [{ Name: not null }, { Name: not null }]);
        var ids = input.Teams.Select(t => t.TeamId).ToArray();
        CheckIds(ids, 2);
        var lesson = await write.LessonAsync(tool, input.LessonId, token);
        var schedule = Live(await write.Db.Schedules.FindAsync([write.WorkspaceId, tool, input.LessonId, input.ScheduleId], token),
            write.ExpectedRevision);
        Match(schedule.Stage == "setup" && !await write.Db.Teams.AnyAsync(t => t.WorkspaceId == write.WorkspaceId &&
            t.Tool == tool && t.LessonId == input.LessonId && (t.Audit.DeletedUtc == null || ids.Contains(t.RowId)), token));
        var rows = new ImportRows(write.Db, write.WorkspaceId, write.Keys, write.Stamp);
        new TeamImport(rows).ImportTeams(lesson, input.Teams.Select(t => new Side(t.Name, [], t.Color)).ToArray(),
            ids.Select(id => new LessonImport.TeamIds(id, [])).ToArray());
    }

    private static async Task<(Schedule Schedule, GameMatch Game)> FixtureAsync(TeachingWrite write, Guid lessonId, Guid scheduleId,
        Guid matchId, CancellationToken token)
    {
        const LessonTool tool = LessonTool.Gramy;
        await write.LessonAsync(tool, lessonId, token);
        var schedule = Live(await write.Db.Schedules.FindAsync([write.WorkspaceId, tool, lessonId, scheduleId], token));
        var match = Live(await write.Db.GameMatches
            .FindAsync([write.WorkspaceId, tool, lessonId, scheduleId, matchId], token), write.ExpectedRevision);
        return (schedule, match);
    }

    internal static async Task AdjustScoreAsync(TeachingWrite write, AdjustScore input, CancellationToken token)
    {
        Require(input.Side is 0 or 1 && input.Delta is 1 or -1);
        var (schedule, match) = await FixtureAsync(write, input.LessonId, input.ScheduleId, input.MatchId, token);
        Match(schedule.Score == true && (match.Started == true || match.Done == true));
        var fields = write.Keys.For(match);
        var score = fields.Open<long[]>("score", match.ScoreCipher!);
        score[input.Side] += input.Delta;
        Match(score[input.Side] is >= 0 and <= SyncCommand.MaxCounter);
        write.Change(match);
        match.ScoreCipher = fields.Seal("score", score);
    }

    internal static async Task StartMatchAsync(TeachingWrite write, StartMatch input, CancellationToken token)
    {
        var (schedule, match) = await FixtureAsync(write, input.LessonId, input.ScheduleId, input.MatchId, token);
        Match(schedule.Stage == "live" && match.Done == false && match.Started == false && input.Court >= 1 && input.Court <= schedule.Courts);
        var teams = write.Db.Teams.Where(t => t.WorkspaceId == write.WorkspaceId && t.Tool == LessonTool.Gramy &&
            t.LessonId == input.LessonId && t.Audit.DeletedUtc == null);
        Match(input.Court <= await teams.CountAsync(token) / 2 &&
            await teams.CountAsync(t => t.RowId == match.TeamAId || t.RowId == match.TeamBId, token) == 2);
        Match(!await write.Db.GameMatches.AnyAsync(other => other.WorkspaceId == write.WorkspaceId && other.Tool == LessonTool.Gramy &&
            other.LessonId == input.LessonId && other.ScheduleId == input.ScheduleId && other.Audit.DeletedUtc == null &&
            other.Started == true && other.Done == false && (other.Court == input.Court || other.TeamAId == match.TeamAId ||
            other.TeamBId == match.TeamAId || other.TeamAId == match.TeamBId || other.TeamBId == match.TeamBId), token));
        var now = new DateTimeOffset(write.Stamp.Utc).ToUnixTimeMilliseconds();
        Match(match.Left > 0 && match.Left <= (SyncCommand.MaxCounter - now) / 1000);
        var ends = now + match.Left!.Value * 1000;
        write.Change(match);
        match.Court = input.Court;
        match.Started = true;
        match.Ends = ends;
    }

    internal static async Task FinishMatchAsync(TeachingWrite write, FinishMatch input, CancellationToken token)
    {
        var (schedule, match) = await FixtureAsync(write, input.LessonId, input.ScheduleId, input.MatchId, token);
        Match(schedule.Stage == "live" && match.Started == true && match.Done == false);
        var cells = write.Keys.For(match);
        if (match.LineupCipher is { } snapshot)
        {
            // Some saves captured the lineup at start. Authenticate it without replacing it with today's names.
            _ = cells.Open<Side[]>("lineup", snapshot);
        }
        else
        {
            var sides = new[] { await LineupAsync(match.TeamAId!.Value), await LineupAsync(match.TeamBId!.Value) };
            match.LineupCipher = cells.Seal("lineup", sides);
        }
        var left = match.Ends == 0 ? match.Left!.Value :
            Math.Max(0, (match.Ends!.Value - new DateTimeOffset(write.Stamp.Utc).ToUnixTimeMilliseconds() + 999) / 1000);
        write.Change(match);
        match.Done = true;
        match.Left = left;
        match.Ends = 0;
        if (!await write.Db.GameMatches.AnyAsync(other => other.WorkspaceId == write.WorkspaceId && other.Tool == LessonTool.Gramy &&
            other.LessonId == input.LessonId && other.ScheduleId == input.ScheduleId && other.RowId != input.MatchId &&
            other.Audit.DeletedUtc == null && other.Done == false, token))
        {
            write.Change(schedule);
            schedule.Stage = "finished";
        }

        async Task<Side> LineupAsync(Guid teamId)
        {
            var team = Live(await write.Db.Teams.FindAsync([write.WorkspaceId, LessonTool.Gramy, input.LessonId, teamId], token));
            Match(team.Revision <= write.BaseCursor);
            var cells = write.Keys.For(team);
            var rows = await write.Db.TeamMembers.AsNoTracking()
                .Where(m => m.WorkspaceId == write.WorkspaceId && m.Tool == LessonTool.Gramy &&
                m.LessonId == input.LessonId && m.TeamId == teamId && m.Audit.DeletedUtc == null).OrderBy(m => m.Position).ToListAsync(token);
            Match(rows.All(m => m.Revision <= write.BaseCursor));
            var members = rows.Select(m => TeachingSnapshot.ReadStudent(write.Keys.For(m), m.SourceIdCipher, m.NameCipher,
                m.AttendanceCipher, m.ExtensionsCipher)).ToArray();
            return new Side(cells.Read("name", team.NameCipher!), members, team.Color) { Extra = cells.Extras(team.ExtensionsCipher) };
        }
    }
}
