using System.Net;
using System.Net.Http.Json;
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

public sealed class LessonLibraryTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Fact]
    public async Task TeachingCopyRequiresReconfirmationAfterUnpinAndOmitsTheMarkerAsync()
    {
        var (id, device, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var pin = (await ReadSnapshotAsync(db)).Pins.First().Key;
        var unpin = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 1, new { pin.LessonId, pinId = pin.RowId });
        await SyncJsonAsync(SendTeachingAsync(client, "sklady/unpin", unpin));
        var copyId = Guid.NewGuid();
        var ids = CopyIds();
        var copy = unpin with { MutationId = Guid.NewGuid(), Change = new { pin.LessonId, copyId, sourceId = "copy", name = "Copy", ids = new { participants = ids.Participants, teams = ids.Teams } } };
        await SyncJsonAsync(SendTeachingAsync(client, "sklady/copy", copy), HttpStatusCode.Conflict);
        Assert.False(await db.Lessons.AnyAsync(l => l.RowId == copyId, Token));
        Assert.Equal(2, await db.MutationReceipts.CountAsync(Token));
        await SyncJsonAsync(SendTeachingAsync(client, "sklady/copy", copy with { BaseCursor = 2 }));
        var data = await ReadSnapshotAsync(db);
        Assert.Contains(data.Lessons, l => l.Key.LessonId == copyId);
        Assert.DoesNotContain(data.Pins, p => p.Key.LessonId == copyId);
    }

    [Theory]
    [InlineData("losik", (int)LessonTool.Losik)]
    [InlineData("sklady", (int)LessonTool.Sklady)]
    [InlineData("gramy", (int)LessonTool.Gramy)]
    public async Task TeachingScopedDeleteChecksChildRevisionsAndLeavesOnlyMarkersAsync(string tool, int number)
    {
        var (id, device, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var data = await ReadSnapshotAsync(db);
        var lessonId = data.Lessons.Single(r => (int)r.Key.Tool == number && r.Position.HasValue).Key.LessonId;
        var participantId = data.Participants.First(r => r.Key.LessonId == lessonId).Key.RowId;
        var rename = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 1, new { tool, lessonId, participantId, name = "Change" });
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/rename-participant", rename));
        var delete = rename with { Change = new { tool, lessonId }, MutationId = Guid.NewGuid() };
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/delete", delete), HttpStatusCode.Conflict);
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/delete", delete with { BaseCursor = 2 }));
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/rename-participant", rename with { MutationId = Guid.NewGuid(), ExpectedRevision = 2 }), HttpStatusCode.Conflict);
        Assert.Equal(6, (await ReadSnapshotAsync(db)).Lessons.Count);
        var removed = await db.Lessons.SingleAsync(r => r.RowId == lessonId, Token);
        Assert.Null(removed.NameCipher);
        Assert.Null(removed.SourceIdCipher);
        Assert.Equal(3, removed.Revision);
    }

    [Fact]
    public async Task TeachingCreatesFirstLibraryAndRefreshRetainsGuestsAndTechnicalIdentitiesAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = Assert.Single(await ListAsync(client)).Id;
        var initial = TeachingData(id, classes: 1);
        var classroom = initial.Documents.Single(r => r.Key == "class:legacy:1");
        initial.Documents[^1] = classroom with
        {
            Contents = """{"id":"legacy:1","name":"Updated","students":[{"id":"p","name":"Fresh"},{"id":"n","name":"New","absent":true}]}""",
        };
        await SyncJsonAsync(client.PostAsJsonAsync($"{TeachingPath}/initial-upload?deviceId={device}", initial, Token));
        var lessonId = Guid.NewGuid();
        var roster = new
        {
            classId = "legacy:1",
            label = "Old",
            students = new object[] { new { id = "p", name = "Before" }, new { id = "removed", name = "Gone" }, new { id = "g", name = "Guest", temporary = true } },
            excluded = new[] { "p", "removed" },
        };
        var lesson = new { id = "copy", name = "Class copy", roster, data = new { mode = "queue", current = "g", queue = new[] { "g" }, drawn = Array.Empty<string>(), served = Array.Empty<string>() } };
        var participants = new[] { Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid() };
        var request = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 0, new { lessonId, lesson, ids = new { participants } });
        foreach (var invalid in new Guid[][] { [], [participants[0], participants[0], participants[2]], [.. participants[..2], Guid.Empty] })
        {
            using var refused = await SendTeachingAsync(client, "losik/create", request with
            {
                Change = new { lessonId, lesson, ids = new { participants = invalid } },
            });
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }
        await SyncJsonAsync(SendTeachingAsync(client, "losik/create", request));
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var before = await ReadSnapshotAsync(db);
        Assert.Equal(participants, before.Participants.Select(p => p.Key.RowId!.Value));
        var classId = before.Classes.Single().Key;
        var added = Guid.NewGuid();
        var refresh = new { tool = "losik", lessonId, classId, classRevision = 1, addedParticipantIds = new[] { added } };
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/refresh", new(id, device, Guid.NewGuid(), 0, 2, 2,
            refresh with { addedParticipantIds = [participants[0]] })), HttpStatusCode.Conflict);
        using var missing = await SendTeachingAsync(client, "lessons/refresh", new(id, device, Guid.NewGuid(), 0, 2, 2,
            refresh with { addedParticipantIds = [] }));
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/refresh", new(id, device, Guid.NewGuid(), 0, 2, 2, refresh)));
        var refreshed = await ReadSnapshotAsync(db);
        Assert.Equal(["Fresh", "New", "Guest"], refreshed.Participants.Select(p => p.Value!.Name));
        Assert.Equal([participants[0], added, participants[2]], refreshed.Participants.Select(p => p.Key.RowId!.Value));
        Assert.True(refreshed.Participants[2].Value!.Temporary);
        var draw = refreshed.Draws.Single(d => d.Key.LessonId == lessonId);
        Assert.Equal(["g", "n"], draw.Value!.Queue);
        Assert.True(refreshed.Participants[1].Value!.Absent);
        Assert.Equal(["p"], refreshed.Lessons.Single(l => l.Key.LessonId == lessonId).Value!.Roster!.Excluded);
        Assert.Equal(3, draw.Revision);
        var progress = lesson.data with { current = "removed", drawn = new[] { "removed" } };
        await SyncJsonAsync(SendTeachingAsync(client, "losik/draw", new(id, device, Guid.NewGuid(), 0, 2, 2,
            new { lessonId, progress })), HttpStatusCode.Conflict);
        var setId = Guid.NewGuid();
        var set = JsonElement.Parse("""{"id":"set","name":"New set","color":0,"tasks":[{"id":"t","title":"Secret","url":"https://example.org/"}],"round":null}""");
        await SyncJsonAsync(SendTeachingAsync(client, "ocenomat/create", new(id, device, Guid.NewGuid(), 0, 3, 0, new { setId, set, ids = new { tasks = new[] { Guid.NewGuid() } } })));
        var created = await ReadSnapshotAsync(db);
        Assert.Equal(setId, created.Layouts.Single().Value!.ActiveSetId);
        await SyncJsonAsync(SendTeachingAsync(client, "ocenomat/delete", new(id, device, Guid.NewGuid(), 0, 4, 4,
            new { setId, layoutRevision = 4 })));
        Assert.Empty((await ReadSnapshotAsync(db)).Tasks);
    }
}
