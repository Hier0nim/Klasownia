using System.Text.Json;
using Klasownia.Api.Classroom;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static Klasownia.Api.Tests.Classroom.Games.GamesTestHost;

namespace Klasownia.Api.Tests.Classroom.Games;

public sealed class TournamentStorageTests : IAsyncDisposable
{
    private readonly GamesTestHost _host = new();
    private Guid _workspace;
    private static CancellationToken Token => TestContext.Current.CancellationToken;
    private const string TournamentId = "00000000-0000-4000-8000-000000000001";
    private const string Match1 = "00000000-0000-4000-8000-000000000002";
    private const string Match2 = "00000000-0000-4000-8000-000000000003";
    private const string OtherTournamentId = "00000000-0000-4000-8000-000000000004";

    public async ValueTask DisposeAsync() => await _host.DisposeAsync();

    private async Task EnsureWorkspaceAsync()
    {
        await _host.InitializeAsync();
        if (_workspace == Guid.Empty)
        {
            _workspace = await _host.CreateWorkspaceAsync();
        }
    }

    private static Target Play(string id = TournamentId) => new("play", id);
    private static Target Schedule(string id = TournamentId) => new("schedule", id);
    private static Target Occupancy(string id = TournamentId) => new("occupancy", id);
    private static Target Score(string matchId, string id = TournamentId) => new("score", id, matchId);

    private static JsonElement PlayJson(string state) => Json($$"""{"state":"{{state}}"}""");
    private static JsonElement ScheduleJson(params string[] matchIds) =>
        Json("{\"matchIds\":[" + string.Join(",", matchIds.Select(id => $"\"{id}\"")) + "]}");
    private static JsonElement OccupancyJson(params long[] slots) =>
        Json("{\"slotIndices\":[" + string.Join(",", slots) + "]}");
    private static JsonElement ScoreJson(long home, long away) =>
        Json($$"""{"home":{{home}},"away":{{away}}}""");

    private static List<Mutation> InitMutations(string id = TournamentId, string[]? matchIds = null,
        long[]? slots = null, string playState = "open", long scoreHome = 0, long scoreAway = 0,
        bool includeScore = true)
    {
        var matches = matchIds ?? [Match1, Match2];
        var result = new List<Mutation>
        {
            Put(Play(id), "absent", PlayJson(playState)),
            Put(Schedule(id), "absent", ScheduleJson(matches)),
            Put(Occupancy(id), "absent", OccupancyJson(slots ?? [0, 1])),
        };
        if (includeScore)
        {
            var first = true;
            foreach (var match in matches.Distinct(StringComparer.Ordinal))
            {
                result.Add(Put(Score(match, id), "absent",
                    ScoreJson(first ? scoreHome : 0, first ? scoreAway : 0)));
                first = false;
            }
        }
        return result;
    }

    private async Task InitializeTournamentAsync(string id = TournamentId)
    {
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(), InitMutations(id)));
    }

    [Fact]
    public async Task TournamentLifecycleKeepsIndependentScoresAndFixedMembershipAsync()
    {
        await EnsureWorkspaceAsync();
        await InitializeTournamentAsync();
        var targets = new HashSet<Target>
        {
            Play(), Schedule(), Occupancy(), Score(Match1), Score(Match2),
        };
        var initial = await _host.ReadAsync(_workspace, targets);
        Assert.Equal("open", Assert.IsType<TournamentWire.Play>(initial[Play()]).State);
        Assert.Equal([Match1, Match2],
            Assert.IsType<TournamentWire.Schedule>(initial[Schedule()]).MatchIds);
        Assert.Equal([0L, 1L],
            Assert.IsType<TournamentWire.Occupancy>(initial[Occupancy()]).SlotIndices);
        Assert.Equal(0, Assert.IsType<TournamentWire.Score>(initial[Score(Match1)]).Home);

        var scoreTarget = Score(Match1);
        var scoreGuards = new HashSet<Target> { Play(), Schedule(), Occupancy(), scoreTarget };
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(scoreTarget, "v1", ScoreJson(4, 2))], scoreGuards));
        var scored = await _host.ReadAsync(_workspace, targets);
        var match1 = Assert.IsType<TournamentWire.Score>(scored[Score(Match1)]);
        Assert.Equal((4L, 2L), (match1.Home, match1.Away));
        var match2 = Assert.IsType<TournamentWire.Score>(scored[Score(Match2)]);
        Assert.Equal((0L, 0L), (match2.Home, match2.Away));
        await using (var db = _host.Open())
        {
            Assert.Equal(2, await db.Set<ScoreRow>().CountAsync(Token));
        }

        var reorderGuards = new HashSet<Target> { Play(), Schedule(), Occupancy() };
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [
                Put(Schedule(), "v1", ScheduleJson(Match2, Match1)),
                Put(Occupancy(), "v1", OccupancyJson(1, 0)),
            ], reorderGuards));
        var reordered = await _host.ReadAsync(_workspace, targets);
        Assert.Equal([Match2, Match1],
            Assert.IsType<TournamentWire.Schedule>(reordered[Schedule()]).MatchIds);
        Assert.Equal([1L, 0L],
            Assert.IsType<TournamentWire.Occupancy>(reordered[Occupancy()]).SlotIndices);

        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Put(Schedule(), "v1", ScheduleJson(Match2, "00000000-0000-4000-8000-000000000009"))],
                reorderGuards)));
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Put(Occupancy(), "v1", OccupancyJson(1, 2))], reorderGuards)));

        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(Play(), "v1", PlayJson("started"))], new HashSet<Target> { Play() }));
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Put(scoreTarget, "v2", ScoreJson(5, 2))], scoreGuards)));
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Put(Play(), "v2", PlayJson("completed"))], new HashSet<Target> { Play() })));
    }

    [Fact]
    public async Task ScoreEditRequiresMandatoryReadGuardsAndCompletedPlayIsTerminalAsync()
    {
        await EnsureWorkspaceAsync();
        await InitializeTournamentAsync();
        var scoreTarget = Score(Match1);
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Put(scoreTarget, "v1", ScoreJson(1, 0))],
                new HashSet<Target> { scoreTarget })));

        await using (var db = _host.Open())
        {
            await db.Database.ExecuteSqlRawAsync(
                $"UPDATE ClassroomPlays SET State = 'completed' WHERE TournamentId = '{TournamentId}'",
                Token);
        }
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Put(Play(), "v1", PlayJson("open"))], new HashSet<Target> { Play() })));
    }

    [Theory]
    [InlineData("duplicate-match")]
    [InlineData("single-slot")]
    [InlineData("duplicate-slot")]
    [InlineData("nonzero-score")]
    [InlineData("extra-score")]
    [InlineData("missing-score")]
    [InlineData("completed-play")]
    public async Task InvalidTournamentInitializationThrowsAsync(string name)
    {
        await EnsureWorkspaceAsync();
        var mutations = name switch
        {
            "duplicate-match" => InitMutations(matchIds: [Match1, Match1]),
            "single-slot" => InitMutations(slots: [0]),
            "duplicate-slot" => InitMutations(slots: [0, 0]),
            "nonzero-score" => InitMutations(scoreHome: 1),
            "extra-score" => [.. InitMutations(matchIds: [Match1]),
                Put(Score(Match2), "absent", ScoreJson(0, 0))],
            "missing-score" => InitMutations(includeScore: false),
            "completed-play" => InitMutations(playState: "completed"),
            _ => throw new InvalidOperationException(),
        };
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(), mutations)));
    }

    [Fact]
    public async Task LateInitializationAndDurableRemovalAreRejectedAsync()
    {
        await EnsureWorkspaceAsync();
        var scheduleTarget = Schedule(OtherTournamentId);
        var playTarget = Play(OtherTournamentId);
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Put(scheduleTarget, "absent", ScheduleJson(Match1))],
                new HashSet<Target> { scheduleTarget, playTarget })));
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Remove(Play(), "v1")], new HashSet<Target> { Play() })));
    }

    [Fact]
    public async Task TournamentRowsAndForeignKeysStayWithinWorkspaceAsync()
    {
        await EnsureWorkspaceAsync();
        await InitializeTournamentAsync();
        var other = await _host.CreateWorkspaceAsync();
        await _host.ApplyAsync(other, MakeEdit(other, Guid.NewGuid(), InitMutations()));
        await _host.ClearAsync(_workspace);
        var targets = new HashSet<Target>
        {
            Play(), Schedule(), Occupancy(), Score(Match1), Score(Match2),
        };
        Assert.Empty(await _host.ReadAsync(_workspace, targets));
        var read = await _host.ReadAsync(other, targets);
        Assert.Equal("open", Assert.IsType<TournamentWire.Play>(read[Play()]).State);

        await using var db = _host.Open();
        var error = await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() =>
            db.Database.ExecuteSqlInterpolatedAsync(
                $"""INSERT INTO ClassroomScheduleMatches (WorkspaceId, TournamentId, Position, MatchId) VALUES ({_workspace}, {TournamentId}, 0, {Match1})""",
                Token));
        Assert.Equal(787, error.SqliteExtendedErrorCode);
    }
}
