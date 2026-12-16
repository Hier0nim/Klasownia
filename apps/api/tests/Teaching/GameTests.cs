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
