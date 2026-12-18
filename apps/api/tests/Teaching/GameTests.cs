using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Klasownia.Api.Tests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.SaveData;
using static Klasownia.Api.Tests.Support.SyncRequests;

namespace Klasownia.Api.Tests.Teaching;

public sealed class GameTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Theory]
    [InlineData("array")]
    [InlineData("team")]
    [InlineData("name")]
    public async Task QuickMatchRejectsNullsWithoutCreatingEitherTeamAsync(string missing)
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = await InitializeTeachingAsync(client, id);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var schedule = (await ReadSnapshotAsync(db)).Schedules.Single();
        object?[]? teams = missing == "array" ? null :
        [
            new { teamId = Guid.NewGuid(), name = "A", color = 0 },
            missing == "team" ? null : new { teamId = Guid.NewGuid(), name = missing == "name" ? null : "B", color = 1 },
        ];
        var request = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, schedule.Revision,
            new { schedule.Key.LessonId, schedule.Key.ScheduleId, teams });
        using var response = await SendTeachingAsync(client, "gramy/quick-match", request);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var result = await ReadSnapshotAsync(db);
        Assert.Equal(1, result.Cursor);
        Assert.Empty(result.Teams);
    }

    [Fact]
    public async Task QuickMatchAddsTwoStableTeamsOnceOnlyToAnEmptyScheduleAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = await InitializeTeachingAsync(client, id);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var schedule = (await ReadSnapshotAsync(db)).Schedules.Single();
        var teams = new[] { new { teamId = Guid.NewGuid(), name = "A", color = 0 }, new { teamId = Guid.NewGuid(), name = "B", color = 1 } };
        var request = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, schedule.Revision,
            new { schedule.Key.LessonId, schedule.Key.ScheduleId, teams });
        const string path = "gramy/quick-match";
        var ack = await SyncJsonAsync(SendTeachingAsync(client, path, request));
        Assert.True(JsonElement.DeepEquals(ack, await SyncJsonAsync(SendTeachingAsync(client, path, request))));
        await SyncJsonAsync(SendTeachingAsync(client, path, request with { MutationId = Guid.NewGuid() }), HttpStatusCode.Conflict);
        var result = await ReadSnapshotAsync(db);
        Assert.Equal(teams.Select(t => t.teamId), result.Teams.OrderBy(t => t.Position).Select(t => t.Key.RowId!.Value));
        Assert.Equal(teams.Select(t => t.name), result.Teams.OrderBy(t => t.Position).Select(t => t.Value!.Name));
        Assert.All(result.Teams, t => Assert.Equal(2, t.Revision));
        Assert.Equal(schedule.Revision, result.Schedules.Single().Revision);
    }

    [Fact]
    public async Task TeachingFinishKeepsTheImportedLineupAsync()
    {
        var (id, device, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var match = await db.GameMatches.AsNoTracking().FirstAsync(m => m.Started == true && m.Done == false, Token);
        var request = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 1,
            new { match.LessonId, match.ScheduleId, matchId = match.RowId });
        var ack = await SyncJsonAsync(SendTeachingAsync(client, "gramy/finish", request));
        Assert.True(JsonElement.DeepEquals(ack, await SyncJsonAsync(SendTeachingAsync(client, "gramy/finish", request))));
        var result = (await ReadSnapshotAsync(db)).Matches.Single(m => m.Key.RowId == match.RowId);
        Assert.True(result.Value!.Done);
        Assert.Equal("At start", result.Value.Teams![0].Name);
        Assert.Equal(match.LineupCipher, (await db.GameMatches.SingleAsync(m => m.RowId == match.RowId, Token)).LineupCipher);
    }

    [Theory]
    [InlineData("live", HttpStatusCode.OK, "finished", 2)]
    [InlineData("paused", HttpStatusCode.Conflict, "paused", 1)]
    public async Task OnlyLiveFinalMatchFinishesScheduleAsync(string stage, HttpStatusCode status, string next, long revision)
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = await DeviceIdAsync(client);
        var initial = TeachingData(id);
        initial.Documents[^1] = new("gramy:initial", $$"""
            {"id":"initial","name":"","data":{"teams":[{"name":"a","members":[]},{"name":"b","members":[]}],
            "matches":[{"a":0,"b":1,"slot":1,"court":1,"score":[1,2],"clock":{"seconds":60,"left":12,"ends":0},"done":false,"started":true}],
            "courts":1,"duration":30,"minutes":4,"change":1,"score":true,"stage":"{{stage}}"} }
            """);
        await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Upload, device), initial, Token));
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var match = await db.GameMatches.AsNoTracking().SingleAsync(Token);
        var request = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 1,
            new { match.LessonId, match.ScheduleId, matchId = match.RowId });
        await SyncJsonAsync(SendTeachingAsync(client, "gramy/finish", request), status);
        var result = await ReadSnapshotAsync(db);
        Assert.Equal(next, result.Schedules.Single().Value!.Stage);
        Assert.Equal(revision, result.Schedules.Single().Revision);
        Assert.Equal(revision, result.Matches.Single().Revision);
        Assert.Equal(next == "finished", result.Matches.Single().Value!.Done);
    }
}
