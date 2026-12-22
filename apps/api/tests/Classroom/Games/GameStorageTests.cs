using System.Text;
using System.Text.Json;
using Klasownia.Api.Classroom;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static Klasownia.Api.Tests.Classroom.Games.GamesTestHost;

namespace Klasownia.Api.Tests.Classroom.Games;

public sealed class GameStorageTests : IAsyncDisposable
{
    private readonly GamesTestHost _host = new();
    private Guid _workspace;
    private static CancellationToken Token => TestContext.Current.CancellationToken;

    public async ValueTask DisposeAsync() => await _host.DisposeAsync();

    private async Task EnsureWorkspaceAsync()
    {
        await _host.InitializeAsync();
        if (_workspace == Guid.Empty)
        {
            _workspace = await _host.CreateWorkspaceAsync();
        }
    }

    private static Target GameTarget(string id) => new("game", id);

    private static string GameJson(string id, string name = "Lekcja", string stage = "setup",
        string teams = "[]", string matches = "[]", string? extraData = null,
        string? roster = null, bool? archived = null, string? courtChoices = null)
    {
        var extras = extraData is null ? "" : "," + extraData;
        var rosterField = roster is null ? "" : $",\"roster\":{roster}";
        var archivedField = archived is null ? "" : $",\"archived\":{(archived.Value ? "true" : "false")}";
        var choices = courtChoices is null ? "" : $",\"courtChoices\":{courtChoices}";
        return $$"""
            {"header":{"id":{{JsonSerializer.Serialize(id)}},"name":{{JsonSerializer.Serialize(name)}}},
             "data":{"teams":{{teams}},"matches":{{matches}},"courts":2,"duration":30,"minutes":4,
                     "change":1,"score":true,"stage":"{{stage}}"{{choices}}{{extras}}}{{rosterField}}{{archivedField}}}
            """;
    }

    private const string TwoTeams = """
        [{"teamId":"t1","name":"Lisy","color":0,"members":[
            {"id":"p1","name":"Ala 91f","label":2,"temporary":true,"absent":false,"studentExtra":{"x":[1,null]}}]},
         {"teamId":"t2","name":"Sowy","color":1,"members":[{"id":"p2","name":"Ola 42e"}]}]
        """;

    private const string FourTeams = """
        [{"name":"A","members":[]},{"name":"B","members":[]},
         {"name":"C","members":[]},{"name":"D","members":[]}]
        """;

    private static string Match(int a, int b, long court = 1, long slot = 1, bool started = false,
        bool done = false, long home = 0, long away = 0, string extra = "") =>
        $$"""
        {"a":{{a}},"b":{{b}},"slot":{{slot}},"court":{{court}},
         "score":[{{home}},{{away}}],
         "clock":{"seconds":60,"left":60,"ends":0,"clockExtra":"keep"},
         "done":{{(done ? "true" : "false")}},"started":{{(started ? "true" : "false")}}{{extra}}}
        """;

    [Fact]
    public async Task ConcurrentDraftsCannotClaimTheSameGroupUntilTheFirstIsArchivedAsync()
    {
        await EnsureWorkspaceAsync();
        var roster = $$"""{"classId":"{{Guid.NewGuid()}}","label":"7B","students":[],"excluded":[]}""";
        var first = GameTarget("first");
        var second = GameTarget("second");
        var pending = MakeEdit(_workspace, Guid.NewGuid(),
            [Put(second, "absent", Json(GameJson("second", roster: roster)))]);
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(first, "absent", Json(GameJson("first", roster: roster)))]));
        await Assert.ThrowsAsync<StaleEditException>(() => _host.ApplyAsync(_workspace, pending));
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(first, "v1", Json(GameJson("first", roster: roster, archived: true)))]));
        await _host.ApplyAsync(_workspace, pending);
    }

    [Fact]
    public async Task GameRoundTripPreservesWebShapeOrderAndEncryptsContentAsync()
    {
        await EnsureWorkspaceAsync();
        const string gameId = "lekcja/\"7B\" \\ą:1";
        const string secretName = "Synthetic lesson 44a";
        const string secretStudent = "Ala 91f";
        var frozenTeams = """
            [{"name":"Lisy","members":[{"id":"p1","name":"Synthetic frozen 9a"}]},
             {"name":"Sowy","members":[]}]
            """;
        var fixture = Match(0, 1, court: 1, done: true, home: 3, away: 2,
            extra: ",\"resumeOnSession\":false,\"teams\":" + frozenTeams);
        var value = Json(GameJson(gameId, secretName, "finished", TwoTeams, $"[{fixture}]",
            extraData: "\"custom\":{\"v\":1}",
            roster: """
                {"classId":"7b","label":"7B","students":[{"id":"p1","name":"Synthetic roster 2b"}],
                 "excluded":["old-1"],"rosterExtra":true}
                """,
            archived: false, courtChoices: """{"1":0}"""));
        var target = GameTarget(gameId);
        var batch = Guid.NewGuid();
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, batch,
            [Put(target, "absent", value)]));

        var read = await _host.ReadAsync(_workspace, new HashSet<Target> { target },
            expectNoTracking: true);
        var actual = Assert.IsType<GameWire.Game>(read[target]);
        Assert.Equal(["Lisy", "Sowy"], actual.Data.Teams.Select(team => team.Name));
        var serialized = JsonSerializer.SerializeToElement(actual);
        Assert.True(WireParser.JsonEquals(value, serialized), $"{serialized}\n!=\n{value}");

        await using var db = _host.Open();
        var row = await db.Set<GameRow>().AsNoTracking().SingleAsync(Token);
        Assert.DoesNotContain(secretName, Encoding.UTF8.GetString(row.NameCipher));
        var teams = await db.Set<GameTeamRow>().AsNoTracking().OrderBy(item => item.Position)
            .ToListAsync(Token);
        Assert.Equal([0, 1], teams.Select(team => team.Position));
        Assert.All(teams, team => Assert.DoesNotContain("Synthetic",
            Encoding.UTF8.GetString(team.NameCipher)));
        Assert.All(teams, team => Assert.DoesNotContain(secretStudent,
            Encoding.UTF8.GetString(team.MembersCipher)));
        var match = await db.Set<GameMatchRow>().AsNoTracking().SingleAsync(Token);
        Assert.Equal(batch, match.Revision);
        Assert.DoesNotContain("keep", Encoding.UTF8.GetString(match.ClockExtensionsCipher!));
    }

    [Fact]
    public async Task MatchRevisionRecordsOnlyEditedBatchAndKeepsUnchangedMatchesAsync()
    {
        await EnsureWorkspaceAsync();
        const string gameId = "revision-game";
        var target = GameTarget(gameId);
        var firstBatch = Guid.NewGuid();
        var initialMatches = $"[{Match(0, 1, court: 1)},{Match(2, 3, court: 2)}]";
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, firstBatch,
            [Put(target, "absent", Json(GameJson(gameId, teams: FourTeams, matches: initialMatches)))]));

        var secondBatch = Guid.NewGuid();
        var changedMatches =
            $"[{Match(0, 1, court: 1, done: true, home: 1, away: 0)},{Match(2, 3, court: 2)}]";
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, secondBatch,
            [Put(target, "some-version",
                Json(GameJson(gameId, name: "Renamed", teams: FourTeams, matches: changedMatches)))]));

        await using (var db = _host.Open())
        {
            var rows = await db.Set<GameMatchRow>().AsNoTracking()
                .OrderBy(row => row.Position).ToListAsync(Token);
            Assert.Equal([secondBatch, firstBatch], rows.Select(row => row.Revision));
        }

        var thirdBatch = Guid.NewGuid();
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, thirdBatch,
            [Put(target, "some-version",
                Json(GameJson(gameId, name: "Renamed again", teams: FourTeams, matches: changedMatches)))]));
        await using (var db = _host.Open())
        {
            var rows = await db.Set<GameMatchRow>().AsNoTracking()
                .OrderBy(row => row.Position).ToListAsync(Token);
            Assert.Equal([secondBatch, firstBatch], rows.Select(row => row.Revision));
        }
    }

    [Theory]
    [InlineData("live")]
    [InlineData("paused")]
    public async Task StartedGamesKeepTheirTeamIndicesAsync(string stage)
    {
        await EnsureWorkspaceAsync();
        const string id = "cup";
        var target = GameTarget(id);
        var fixtures = $"[{Match(0, 1, started: true, home: 2)}]";
        var initial = Json(GameJson(id, "Cup", stage, TwoTeams, fixtures));
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(), [Put(target, "absent", initial)]));
        var reversed = JsonSerializer.Serialize(Json(TwoTeams).EnumerateArray().Reverse());
        foreach (var teams in new[] { reversed, FourTeams })
        {
            var changed = Json(GameJson(id, "Cup", stage, teams, fixtures));
            await Assert.ThrowsAsync<InvalidEditException>(() =>
                _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(), [Put(target, "v1", changed)])));
        }
        foreach (var replacement in new[]
        {
            "[]",
            $"[{Match(1, 0, started: true)}]",
            $"[{Match(0, 1, slot: 2, started: true)}]",
            $"[{Match(0, 1, court: 2, started: true)}]",
            $"[{Match(0, 1)}]",
        })
        {
            var changed = Json(GameJson(id, "Cup", stage, TwoTeams, replacement));
            await Assert.ThrowsAsync<InvalidEditException>(() =>
                _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(), [Put(target, "v1", changed)])));
        }
    }

    [Fact]
    public async Task LiveGameAllowsIdentifiedTeamEditsAndScoreChangesAsync()
    {
        await EnsureWorkspaceAsync();
        const string id = "live-identified";
        var target = GameTarget(id);
        var initial = Json(GameJson(id, "Cup", "live", TwoTeams,
            $"[{Match(0, 1, started: true)}]"));
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(target, "absent", initial)]));
        const string editedTeams = """
            [{"teamId":"t1","name":"Wilki","color":5,"members":[
                {"id":"p3","name":"Nowa"}]},
             {"teamId":"t2","name":"Sowy","color":1,"members":[{"id":"p2","name":"Ola 42e"}]}]
            """;
        var edited = Json(GameJson(id, "Cup", "live", editedTeams,
            $"[{Match(0, 1, started: true, home: 2, away: 1)}]"));
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(target, "v1", edited)]));
        var read = await _host.ReadAsync(_workspace, new HashSet<Target> { target });
        var stored = Assert.IsType<GameWire.Game>(read[target]);
        Assert.Equal(["t1", "t2"], stored.Data.Teams.Select(team => team.TeamId));
        Assert.Equal(["Wilki", "Sowy"], stored.Data.Teams.Select(team => team.Name));
        Assert.Equal(new long?[] { 5, 1 }, stored.Data.Teams.Select(team => team.Color));
        Assert.Equal([2L, 1L], stored.Data.Matches[0].Score);
    }

    [Theory]
    [InlineData("idless")]
    [InlineData("duplicate")]
    public async Task LiveGameWithAmbiguousTeamIdsAllowsScoresButRejectsTeamChangesAsync(string name)
    {
        await EnsureWorkspaceAsync();
        const string id = "live-legacy";
        var target = GameTarget(id);
        var teams = name == "idless"
            ? """[{"name":"Lisy","members":[]},{"name":"Sowy","members":[]}]"""
            : """[{"teamId":"same","name":"Lisy","members":[]},{"teamId":"same","name":"Sowy","members":[]}]""";
        var initial = Json(GameJson(id, "Cup", "live", teams,
            $"[{Match(0, 1, started: true)}]"));
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(target, "absent", initial)]));
        var scored = Json(GameJson(id, "Cup", "live", teams,
            $"[{Match(0, 1, started: true, home: 3, away: 1)}]"));
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(target, "v1", scored)]));
        var read = await _host.ReadAsync(_workspace, new HashSet<Target> { target });
        Assert.Equal([3L, 1L], Assert.IsType<GameWire.Game>(read[target]).Data.Matches[0].Score);

        var renamed = name == "idless"
            ? """[{"name":"Wilki","members":[]},{"name":"Sowy","members":[]}]"""
            : """[{"teamId":"same","name":"Wilki","members":[]},{"teamId":"same","name":"Sowy","members":[]}]""";
        var changed = Json(GameJson(id, "Cup", "live", renamed,
            $"[{Match(0, 1, started: true, home: 3, away: 1)}]"));
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Put(target, "v2", changed)])));
    }

    [Theory]
    [InlineData("idless")]
    [InlineData("duplicate")]
    public async Task ReplacementPreservesAmbiguousTeamValuesAsync(string name)
    {
        await EnsureWorkspaceAsync();
        const string id = "legacy-backup";
        var target = GameTarget(id);
        var teams = name == "idless"
            ? """[{"name":"Lisy","members":[]},{"name":"Sowy","members":[]}]"""
            : """[{"teamId":"same","name":"Lisy","members":[]},{"teamId":"same","name":"Sowy","members":[]}]""";
        var value = Json(GameJson(id, "Cup", "live", teams,
            $"[{Match(0, 1, started: true, home: 3, away: 1)}]"));
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(target, "absent", value)], replacing: true));
        var read = await _host.ReadAsync(_workspace, new HashSet<Target> { target });
        var stored = Assert.IsType<GameWire.Game>(read[target]);
        Assert.True(WireParser.JsonEquals(value, JsonSerializer.SerializeToElement(stored)));
    }

    [Fact]
    public async Task CompletedGameDataIsImmutableButNameAndArchiveCanChangeAsync()
    {
        await EnsureWorkspaceAsync();
        const string gameId = "finished-game";
        var target = GameTarget(gameId);
        var match = Match(0, 1, court: 1, done: true, home: 1, away: 0);
        var value = Json(GameJson(gameId, "Finished", "finished", TwoTeams, $"[{match}]"));
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(target, "absent", value)]));

        var changed = Json(GameJson(gameId, "Finished", "finished", TwoTeams,
            $"[{Match(0, 1, court: 1, done: true, home: 2, away: 0)}]"));
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Put(target, "v1", changed)])));

        var renamed = Json(GameJson(gameId, "Renamed", "finished", TwoTeams, $"[{match}]",
            archived: true));
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(target, "v1", renamed)]));
        var read = await _host.ReadAsync(_workspace, new HashSet<Target> { target });
        var stored = Assert.IsType<GameWire.Game>(read[target]);
        Assert.Equal("Renamed", stored.Header.Name);
        Assert.True(stored.Archived);
    }

    [Theory]
    [InlineData("unknown-top")]
    [InlineData("header-extra")]
    [InlineData("header-mismatch")]
    [InlineData("courts-zero")]
    [InlineData("conflicting-courts")]
    [InlineData("invalid-clock")]
    [InlineData("bad-court-choice")]
    public async Task InvalidGameValuesThrowInvalidEditAsync(string name)
    {
        await EnsureWorkspaceAsync();
        const string gameId = "bad-game";
        var target = GameTarget(gameId);
        var raw = name switch
        {
            "unknown-top" => """
                {"header":{"id":"bad-game","name":"X"},"data":{"teams":[],"matches":[],"courts":1,
                 "duration":30,"minutes":4,"change":1,"score":true,"stage":"setup"},"extra":true}
                """,
            "header-extra" => """
                {"header":{"id":"bad-game","name":"X","extra":true},"data":{"teams":[],
                 "matches":[],"courts":1,"duration":30,"minutes":4,"change":1,"score":true,
                 "stage":"setup"}}
                """,
            "header-mismatch" => GameJson("other"),
            "courts-zero" => """
                {"header":{"id":"bad-game","name":"X"},"data":{"teams":[],"matches":[],"courts":0,
                 "duration":30,"minutes":4,"change":1,"score":true,"stage":"setup"}}
                """,
            "conflicting-courts" => GameJson(gameId, stage: "live", teams: TwoTeams,
                matches: $"[{Match(0, 1, court: 1, started: true)},{Match(0, 1, court: 1, started: true)}]"),
            "invalid-clock" => GameJson(gameId, teams: TwoTeams,
                matches: """[{"a":0,"b":1,"slot":1,"court":1,"score":[0,0],"clock":{"seconds":-1,"left":0,"ends":0},"done":false,"started":false}]"""),
            "bad-court-choice" => GameJson(gameId, teams: TwoTeams, matches: $"[{Match(0, 1)}]",
                courtChoices: """{"0":0}"""),
            _ => throw new InvalidOperationException(),
        };
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
                [Put(target, "absent", Json(raw))])));
    }

    [Fact]
    public async Task RemovingGameDeletesChildrenAndReadStaysUntrackedAsync()
    {
        await EnsureWorkspaceAsync();
        const string gameId = "remove-game";
        var target = GameTarget(gameId);
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(target, "absent", Json(GameJson(gameId, teams: TwoTeams, matches: $"[{Match(0, 1)}]")))]));
        await _host.ReadAsync(_workspace, new HashSet<Target> { target }, expectNoTracking: true);
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Remove(target, "v1")]));
        Assert.Empty(await _host.ReadAsync(_workspace, new HashSet<Target> { target }));
        await using var db = _host.Open();
        Assert.Equal(0, await db.Set<GameRow>().CountAsync(Token));
        Assert.Equal(0, await db.Set<GameTeamRow>().CountAsync(Token));
        Assert.Equal(0, await db.Set<GameMatchRow>().CountAsync(Token));
    }

    [Fact]
    public async Task ReadBeforeApplyUsesNoTrackingAndAppliesCleanlyAsync()
    {
        await EnsureWorkspaceAsync();
        const string gameId = "read-then-apply";
        var target = GameTarget(gameId);
        var value = Json(GameJson(gameId, teams: TwoTeams, matches: $"[{Match(0, 1)}]"));
        await using var db = _host.Open();
        var workspace = await db.Workspaces.SingleAsync(item => item.Id == _workspace, Token);
        using var protector = db.ProtectRows(workspace);
        var games = new Klasownia.Api.Classroom.Games(db, protector);
        await games.ApplyAsync(MakeEdit(_workspace, Guid.NewGuid(), [Put(target, "absent", value)]),
            Token);
        await db.SaveChangesAsync(Token);
        db.ChangeTracker.Clear();
        var before = await games.ReadAsync(_workspace, new HashSet<Target> { target }, Token);
        Assert.Empty(db.ChangeTracker.Entries());
        Assert.IsType<GameWire.Game>(Assert.Single(before).Value);

        var renamed = Json(GameJson(gameId, name: "After read", teams: TwoTeams,
            matches: $"[{Match(0, 1)}]"));
        await games.ApplyAsync(MakeEdit(_workspace, Guid.NewGuid(),
            [Put(target, "v1", renamed)]), Token);
        await db.SaveChangesAsync(Token);
        var after = await _host.ReadAsync(_workspace, new HashSet<Target> { target });
        Assert.Equal("After read", Assert.IsType<GameWire.Game>(after[target]).Header.Name);
    }

    [Fact]
    public async Task WorkspaceScopingAndClearKeepOtherWorkspaceAsync()
    {
        await EnsureWorkspaceAsync();
        var other = await _host.CreateWorkspaceAsync();
        const string gameId = "shared-game";
        var target = GameTarget(gameId);
        await _host.ApplyAsync(_workspace, MakeEdit(_workspace, Guid.NewGuid(),
            [Put(target, "absent", Json(GameJson(gameId, "Mine", teams: TwoTeams)))]));
        await _host.ApplyAsync(other, MakeEdit(other, Guid.NewGuid(),
            [Put(target, "absent", Json(GameJson(gameId, "Other", teams: TwoTeams)))]));
        await _host.ClearAsync(_workspace);
        Assert.Empty(await _host.ReadAsync(_workspace, new HashSet<Target> { target }));
        var read = await _host.ReadAsync(other, new HashSet<Target> { target });
        Assert.Equal("Other", Assert.IsType<GameWire.Game>(read[target]).Header.Name);
    }
}
