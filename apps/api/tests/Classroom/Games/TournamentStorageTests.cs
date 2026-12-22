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
        long[]? slots = null, string playState = "open", bool includeScore = true)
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
            foreach (var match in matches.Distinct(StringComparer.Ordinal))
            {
                result.Add(Put(Score(match, id), "absent", ScoreJson(0, 0)));
            }
        }
        return result;
    }

    private async Task InitializeTournamentAsync(string id = TournamentId)
    {
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(), InitMutations(id),
            replacing: true));
    }

    [Fact]
    public async Task ReplacementImportsPopulatedTournamentAndReadsEveryNativeRecordAsync()
    {
        await EnsureWorkspaceAsync();
        var populated = new List<Mutation>
        {
            Put(Play(), "absent", PlayJson("started")),
            Put(Schedule(), "absent", ScheduleJson(Match2, Match1)),
            Put(Occupancy(), "absent", OccupancyJson(1, 0)),
            Put(Score(Match2), "absent", ScoreJson(1, 3)),
            Put(Score(Match1), "absent", ScoreJson(4, 2)),
        };
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(), populated,
            replacing: true));
        var targets = new HashSet<Target>
        {
            Play(), Schedule(), Occupancy(), Score(Match1), Score(Match2),
        };
        var read = await _host.ReadAsync(_workspace, targets);
        Assert.Equal("started", Assert.IsType<TournamentWire.Play>(read[Play()]).State);
        Assert.Equal([Match2, Match1],
            Assert.IsType<TournamentWire.Schedule>(read[Schedule()]).MatchIds);
        Assert.Equal([1L, 0L],
            Assert.IsType<TournamentWire.Occupancy>(read[Occupancy()]).SlotIndices);
        Assert.Equal((4L, 2L), (Assert.IsType<TournamentWire.Score>(read[Score(Match1)]).Home,
            Assert.IsType<TournamentWire.Score>(read[Score(Match1)]).Away));
        Assert.Equal((1L, 3L), (Assert.IsType<TournamentWire.Score>(read[Score(Match2)]).Home,
            Assert.IsType<TournamentWire.Score>(read[Score(Match2)]).Away));

        await using var db = _host.Open();
        Assert.Equal("started", (await db.Set<PlayRow>().SingleAsync(Token)).State);
        var scheduled = await db.Set<ScheduleMatchRow>()
            .OrderBy(row => row.Position).Select(row => row.MatchId).ToArrayAsync(Token);
        Assert.Equal([Match2, Match1], scheduled);
        var slots = await db.Set<OccupancySlotRow>()
            .OrderBy(row => row.Position).Select(row => row.SlotIndex).ToArrayAsync(Token);
        Assert.Equal([1L, 0L], slots);
        Assert.Equal(2, await db.Set<ScoreRow>().CountAsync(Token));
    }

    [Theory]
    [InlineData("missing-play")]
    [InlineData("missing-schedule")]
    [InlineData("missing-occupancy")]
    [InlineData("missing-score")]
    [InlineData("extra-score")]
    [InlineData("duplicate-match")]
    [InlineData("single-slot")]
    [InlineData("duplicate-slot")]
    [InlineData("completed-play")]
    public async Task ReplacementRejectsIncompleteOrInvalidFinalGraphAsync(string name)
    {
        await EnsureWorkspaceAsync();
        var mutations = name switch
        {
            "missing-play" => InitMutations().Where(m => m.Target.Kind != "play").ToList(),
            "missing-schedule" => InitMutations().Where(m => m.Target.Kind != "schedule").ToList(),
            "missing-occupancy" => InitMutations().Where(m => m.Target.Kind != "occupancy").ToList(),
            "missing-score" => InitMutations(includeScore: false),
            "extra-score" => [.. InitMutations(matchIds: [Match1]),
                Put(Score(Match2), "absent", ScoreJson(0, 0))],
            "duplicate-match" => InitMutations(matchIds: [Match1, Match1]),
            "single-slot" => InitMutations(slots: [0]),
            "duplicate-slot" => InitMutations(slots: [0, 0]),
            "completed-play" => InitMutations(playState: "completed"),
            _ => throw new InvalidOperationException(),
        };
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(), mutations,
                replacing: true)));
    }

    [Theory]
    [InlineData("play")]
    [InlineData("schedule")]
    [InlineData("occupancy")]
    [InlineData("score")]
    public async Task OrdinaryWritesRejectStandaloneTournamentChangesAsync(string kind)
    {
        await EnsureWorkspaceAsync();
        var mutation = kind switch
        {
            "play" => Put(Play(), "v1", PlayJson("open")),
            "schedule" => Put(Schedule(), "v1", ScheduleJson(Match1)),
            "occupancy" => Put(Occupancy(), "v1", OccupancyJson(0, 1)),
            "score" => Put(Score(Match1), "v1", ScoreJson(1, 0)),
            _ => throw new InvalidOperationException(),
        };
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(), [mutation])));
    }

    [Fact]
    public async Task OrdinaryRemoveOfTournamentRecordIsRejectedAsync()
    {
        await EnsureWorkspaceAsync();
        await InitializeTournamentAsync();
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Remove(Play(), "v1")])));
    }

    [Fact]
    public async Task TournamentRowsAndForeignKeysStayWithinWorkspaceAsync()
    {
        await EnsureWorkspaceAsync();
        await InitializeTournamentAsync();
        var other = await _host.CreateWorkspaceAsync();
        await _host.ApplyAsync(other, MakeEdit(other, Guid.NewGuid(), InitMutations(),
            replacing: true));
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
