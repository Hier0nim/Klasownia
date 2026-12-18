using System.Net;
using System.Text.Json;
using Klasownia.Api.Teaching;
using Klasownia.Api.Tests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.SaveData;
using static Klasownia.Api.Tests.Support.SyncRequests;

namespace Klasownia.Api.Tests.Teaching;

public sealed class ToolCommandsTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Fact]
    public async Task DivisionSettingsCheckOnlyTheDivisionAndLeaveTeamsAndPinsIntactAsync()
    {
        var (id, device, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var before = await ReadSnapshotAsync(db);
        var division = before.Divisions.First();
        var request = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, division.Revision,
            new { division.Key.LessonId, mode = "size", count = 3, size = 5 });
        const string path = "sklady/settings";
        await SyncJsonAsync(SendTeachingAsync(client, path, request));
        await SyncJsonAsync(SendTeachingAsync(client, path, request with { MutationId = Guid.NewGuid() }), HttpStatusCode.Conflict);
        var after = await ReadSnapshotAsync(db);
        var changed = Assert.Single(after.Divisions, row => row.Revision == 2);
        Assert.Equal(division.Key, changed.Key);
        Assert.Equal("size", changed.Value!.Mode);
        Assert.Equal(3, changed.Value.Count);
        Assert.Equal(5, changed.Value.Size);
        Assert.All(after.Teams, row => Assert.Equal(1, row.Revision));
        Assert.All(after.Pins, row => Assert.Equal(1, row.Revision));
    }

    [Fact]
    public async Task TeachingMixedCommandsKeepIndependentMatchesCopiesRoundsAsync()
    {
        var (id, device, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var data = await ReadSnapshotAsync(db);
        var cursor = 1L;
        var gameId = data.Selections.Single(s => s.Key == LessonTool.Gramy).Value!.LessonId;
        var matches = data.Matches.Where(m => m.Key.LessonId == gameId).ToArray();
        var scheduleId = matches[0].Key.ScheduleId;
        var score = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 1,
            new { lessonId = gameId, scheduleId, matchId = matches[0].Key.RowId, side = 0, delta = 1 });
        var ack = await SyncJsonAsync(SendTeachingAsync(client, "gramy/score", score));
        cursor++;
        await ExecuteAsync("gramy/score", new { lessonId = gameId, scheduleId, matchId = matches[1].Key.RowId, side = 1, delta = 1 });
        Assert.True(JsonElement.DeepEquals(ack, await SyncJsonAsync(SendTeachingAsync(client, "gramy/score", score))));
        await SyncJsonAsync(SendTeachingAsync(client, "gramy/score", score with { MutationId = Guid.NewGuid() }), HttpStatusCode.Conflict);
        await ExecuteAsync("gramy/start", new { lessonId = gameId, scheduleId, matchId = matches[2].Key.RowId, court = 2 }, conflict: true);
        await ExecuteAsync("gramy/start", new { lessonId = gameId, scheduleId, matchId = matches[2].Key.RowId, court = 1 });
        await ExecuteAsync("gramy/finish", new { lessonId = gameId, scheduleId, matchId = matches[2].Key.RowId }, cursor);
        var losik = data.Draws[0].Key.LessonId;
        await ExecuteAsync("losik/draw", new
        {
            lessonId = losik,
            progress = new
            {
                mode = "single",
                drawn = new[] { "guest" },
                queue = Array.Empty<string>(),
                served = Array.Empty<string>(),
                current = "guest"
            }
        });
        var sklady = data.Selections.Single(s => s.Key == LessonTool.Sklady).Value!.LessonId;
        var pupil = data.Participants.First(p => p.Key.LessonId == sklady).Key.RowId;
        var copyId = Guid.NewGuid();
        var ids = CopyIds();
        var pinId = Guid.NewGuid();
        await ExecuteAsync("sklady/copy", new
        {
            lessonId = sklady,
            copyId,
            sourceId = "copy",
            name = "Kopia",
            ids = new { ids.Participants, ids.Teams, pins = new[] { pinId } }
        });
        var copied = cursor;
        await ExecuteAsync("lessons/rename-participant", new { tool = "sklady", lessonId = sklady, participantId = pupil, name = "Changed" });
        await ExecuteAsync("lessons/attendance", new { tool = "sklady", lessonId = sklady, participantId = pupil, absent = true }, cursor, conflict: true);
        var originalPin = data.Pins.Single(p => p.Key.LessonId == sklady);
        await ExecuteAsync("sklady/unpin", new { lessonId = sklady, pinId = originalPin.Key.RowId });
        var member = data.Members.Single(p => p.Key.LessonId == sklady);
        await ExecuteAsync("sklady/pin", new { lessonId = sklady, member.Key.TeamId, memberId = member.Key.RowId, pinId = Guid.NewGuid() });
        await ExecuteAsync("teams/rename", new { tool = "sklady", lessonId = sklady, member.Key.TeamId, name = "After" });
        await ExecuteAsync("lessons/select", new { tool = "sklady", lessonId = copyId, lessonRevision = copied, previousRevision = 1 });
        var changed = await ReadSnapshotAsync(db);
        Assert.Equal(ids.Participants, changed.Participants.Where(p => p.Key.LessonId == copyId).Select(p => p.Key.RowId!.Value));
        Assert.Equal(ids.Teams.Select(t => t.TeamId), changed.Teams.Where(p => p.Key.LessonId == copyId).Select(p => p.Key.RowId!.Value));
        Assert.Equal(ids.Teams[0].Members[0], changed.Members.Single(p => p.Key.LessonId == copyId).Key.RowId);
        Assert.Equal(pinId, changed.Pins.Single(p => p.Key.LessonId == copyId).Key.RowId);
        Assert.Equal("Copied", changed.Participants.First(p => p.Key.LessonId == copyId).Value!.Name);
        Assert.Equal("Changed", changed.Participants.First(p => p.Key.LessonId == sklady).Value!.Name);
        Assert.Equal("One", changed.Teams.First(t => t.Key.LessonId == copyId).Value!.Name);
        var setId = data.Sets.Single(s => s.Value!.Id == "set1").Key.SetId;
        var taskId = data.Tasks.Single(t => t.Key.SetId == setId).Key.RowId;
        var box = data.Boxes.Single(b => b.Key.SetId == setId).Key;
        await ExecuteAsync("ocenomat/rename-task", new { setId, taskId, title = "New title" });
        await ExecuteAsync("ocenomat/open", new { setId, box.RoundId, boxId = box.RowId });
        var opened = cursor;
        var shuffle = new { setId, previousRoundId = box.RoundId, roundId = Guid.NewGuid(), boxes = new[] { new { taskId, boxId = Guid.NewGuid(), sourceId = "next" } } };
        await ExecuteAsync("ocenomat/shuffle", shuffle, conflict: true, baseline: opened - 1);
        await ExecuteAsync("ocenomat/shuffle", shuffle);
        await ExecuteAsync("ocenomat/open", new { setId, box.RoundId, boxId = box.RowId }, opened, conflict: true);
        await ExecuteAsync("cyk/command", new { action = "advance" });
        var end = await ReadSnapshotAsync(db);
        Assert.True(end.Timers.Single().Value!.Finished);
        Assert.Empty(end.Turns);
        Assert.Equal("Historic", end.Matches.Single(m => m.Key == matches[0].Key).Value!.Teams![0].Name);
        Assert.Equal(2, end.Matches.Single(m => m.Key == matches[0].Key).Value!.Score[0]);
        var url = $"{TeachingPath}?workspaceId={id}&deviceId={device}&generation=0&after={opened}";
        var delta = await SyncJsonAsync(client.GetAsync(url, Token));
        Assert.True(delta.GetProperty("turns")[0].GetProperty("deleted").GetBoolean());
        Assert.Contains(delta.GetProperty("boxes").EnumerateArray(), b => b.GetProperty("deleted").GetBoolean() && !b.TryGetProperty("value", out _));
        Assert.Equal(cursor, await db.MutationReceipts.CountAsync(Token));
        _app.AssertNotLogged("Secret title", "https://example.org/?q=%2f", "Historic");

        async Task ExecuteAsync(string operation, object change, long revision = 1, bool conflict = false, long? baseline = null)
        {
            var request = new TeachingRequest(id, device, Guid.NewGuid(), 0, baseline ?? cursor, revision, change);
            using var response = await SendTeachingAsync(client, operation, request);
            Assert.True(response.StatusCode == (conflict ? HttpStatusCode.Conflict : HttpStatusCode.OK), operation + ": " + response.StatusCode);
            if (!conflict)
            {
                cursor++;
                Assert.Equal(cursor, (await ReadSnapshotAsync(db)).Cursor);
            }
        }
    }

    [Fact]
    public async Task OfflineMatchAndBoxEditsUseCallerIdsWithoutAnInterveningReadAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = await InitializeTeachingAsync(client, id);
        var save = MixedSave(id);
        var lesson = JsonElement.Parse(save.Documents.Single(d => d.Key == "gramy:prev").Contents);
        var lessonId = Guid.NewGuid();
        var scheduleId = Guid.NewGuid();
        var matches = new[] { Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid() };
        var ids = CopyIds();
        var create = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 0,
            new { lessonId, lesson, ids = new { ids.Participants, ids.Teams, scheduleId, matches } });
        var score = new TeachingRequest(id, device, Guid.NewGuid(), 0, 2, 2,
            new { lessonId, scheduleId, matchId = matches[0], side = 0, delta = 1 });
        await SyncJsonAsync(SendTeachingAsync(client, "gramy/create", create));
        var ack = await SyncJsonAsync(SendTeachingAsync(client, "gramy/score", score));
        Assert.True(JsonElement.DeepEquals(ack, await SyncJsonAsync(SendTeachingAsync(client, "gramy/score", score))));
        var set = JsonElement.Parse(save.Documents.Single(d => d.Key == "cabinet:set1").Contents);
        var setId = Guid.NewGuid();
        var roundId = Guid.NewGuid();
        var boxId = Guid.NewGuid();
        var taskId = Guid.NewGuid();
        var cabinet = new TeachingRequest(id, device, Guid.NewGuid(), 0, 3, 0,
            new { setId, set, ids = new { tasks = new[] { taskId }, roundId, boxes = new[] { boxId } } });
        var open = new TeachingRequest(id, device, Guid.NewGuid(), 0, 4, 4, new { setId, roundId, boxId });
        await SyncJsonAsync(SendTeachingAsync(client, "ocenomat/create", cabinet));
        await SyncJsonAsync(SendTeachingAsync(client, "ocenomat/open", open));
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var data = await ReadSnapshotAsync(scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>());
        Assert.Equal(2, data.Matches.Single(m => m.Key.RowId == matches[0]).Value!.Score[0]);
        Assert.Equal(taskId, data.Boxes.Single().Value!.TaskId);
        Assert.True(data.Boxes.Single().Value!.Opened);
    }

    [Fact]
    public async Task TeachingTwoDevicesRaceTheSameTimerPhaseAndOnlyOneTransitionCommitsAsync()
    {
        var (id, device, signed) = await _app.StartTeachingAsync();
        using var first = signed;
        using var second = await _app.SyncClientAsync(id);
        var other = Assert.Single(await ListAsync(second), d => d.IsCurrent).Id;
        var command = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 1, new { action = "advance" });
        var responses = await Task.WhenAll(SendTeachingAsync(first, "cyk/command", command),
            SendTeachingAsync(second, "cyk/command", command with { DeviceId = other, MutationId = Guid.NewGuid() }));
        using var left = responses[0];
        using var right = responses[1];
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], responses.Select(r => r.StatusCode).Order());
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(2, await db.MutationReceipts.CountAsync(Token));
        var timer = (await ReadSnapshotAsync(db)).Timers.Single();
        Assert.Equal(2, timer.Revision);
        Assert.Equal(0, timer.Value!.Clock.Ends);
        Assert.True(timer.Value.Finished);
    }
}
