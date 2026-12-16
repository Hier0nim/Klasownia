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

public sealed class AttendanceTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Fact]
    public async Task TeachingLosikAttendanceFencesDrawsAndKeepsServedHistoryAsync()
    {
        var (id, device, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var data = await ReadSnapshotAsync(db);
        var lessonId = data.Draws.First().Key.LessonId;
        var guest = data.Participants.Single(p => p.Key.LessonId == lessonId && p.Value!.Id == "guest");
        var progress = new { mode = "queue", drawn = Array.Empty<string>(), queue = new[] { "guest" }, served = new[] { "p" }, current = "guest" };
        var draw = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 1, new { lessonId, progress });
        await SyncJsonAsync(SendTeachingAsync(client, "losik/draw", draw));
        var change = new { tool = "losik", lessonId, participantId = guest.Key.RowId, absent = true };
        var attendance = draw with { MutationId = Guid.NewGuid(), Change = change };
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/attendance", attendance), HttpStatusCode.Conflict);
        Assert.Equal(2, (await ReadSnapshotAsync(db)).Cursor);
        attendance = attendance with { BaseCursor = 2 };
        var ack = await SyncJsonAsync(SendTeachingAsync(client, "lessons/attendance", attendance));
        Assert.True(JsonElement.DeepEquals(ack, await SyncJsonAsync(SendTeachingAsync(client, "lessons/attendance", attendance))));
        var updated = await ReadSnapshotAsync(db);
        var state = updated.Draws.Single(d => d.Key.LessonId == lessonId);
        Assert.Equal(3, state.Revision);
        Assert.Equal(guest, updated.Participants.Single(p => p.Key == guest.Key));
        var lesson = updated.Lessons.Single(l => l.Key.LessonId == lessonId);
        Assert.Equal(3, lesson.Revision);
        Assert.Equal(["guest"], lesson.Value!.Roster!.Excluded);
        var exported = updated.Export().Single(d => d.Key == "losik:" + lesson.Value.Id).Value.GetProperty("roster");
        Assert.Equal("guest", exported.GetProperty("excluded")[0].GetString());
        Assert.True(exported.GetProperty("students")[0].GetProperty("absent").GetBoolean());
        Assert.False(exported.GetProperty("students")[1].TryGetProperty("absent", out _));
        Assert.Empty(state.Value!.Current);
        Assert.Empty(state.Value.Queue);
        Assert.Equal(["p"], state.Value.Served);
        await SyncJsonAsync(SendTeachingAsync(client, "losik/draw", draw with
        {
            MutationId = Guid.NewGuid(),
            BaseCursor = 2,
            ExpectedRevision = 2,
        }), HttpStatusCode.Conflict);
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/attendance", attendance with
        {
            MutationId = Guid.NewGuid(),
            BaseCursor = 3,
            Change = change with { absent = false },
        }));
        var present = await ReadSnapshotAsync(db);
        Assert.Empty(present.Lessons.Single(l => l.Key.LessonId == lessonId).Value!.Roster!.Excluded);
        var returned = present.Draws.Single(d => d.Key.LessonId == lessonId);
        Assert.Equal(["guest"], returned.Value!.Queue);
        Assert.Equal(["p"], returned.Value.Served);
        Assert.Equal(4, await db.MutationReceipts.CountAsync(Token));
    }

    [Fact]
    public async Task AttendanceFencesAnUntouchedQueueWithoutRewritingProgressAsync()
    {
        var (id, device, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var guest = await db.LessonParticipants.FirstAsync(p => p.Tool == LessonTool.Losik && p.Position == 1, Token);
        var state = db.DrawStates.AsNoTracking().Where(d => d.LessonId == guest.LessonId);
        var before = await state.SingleAsync(Token);
        var request = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 1,
            new { tool = "losik", guest.LessonId, participantId = guest.RowId, absent = true });
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/attendance", request));
        var after = await state.SingleAsync(Token);
        Assert.Equal(2, after.Revision);
        Assert.Equal(before.ProgressCipher, after.ProgressCipher);
        await SyncJsonAsync(SendTeachingAsync(client, "losik/draw", request with
        {
            MutationId = Guid.NewGuid(),
            Change = new
            {
                guest.LessonId,
                progress = new
                {
                    mode = "single",
                    current = "guest",
                    drawn = new[] { "guest" },
                    queue = Array.Empty<string>(),
                    served = Array.Empty<string>()
                }
            },
        }), HttpStatusCode.Conflict);
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/attendance", request with { MutationId = Guid.NewGuid(), BaseCursor = 2 }));
        var delta = await SyncJsonAsync(client.GetAsync(TeachingQuery(id, device) + "&after=2", Token));
        Assert.Equal(3, delta.GetProperty("cursor").GetInt64());
        Assert.Empty(delta.GetProperty("draws").EnumerateArray());
        Assert.Empty(delta.GetProperty("lessons").EnumerateArray());
        Assert.Empty(delta.GetProperty("participants").EnumerateArray());
    }

    [Fact]
    public async Task InitiallyExcludedParticipantCanReturnWithoutChangingMetadataOrReadingSiblingsAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = await DeviceIdAsync(client);
        var input = TeachingData(id);
        input.Documents[2] = new("losik:initial", """
            {"id":"initial","name":"","roster":{"classId":"a","label":"A","excluded":["p","other"],
            "students":[{"id":"p","name":"First","absent":true},{"id":"other","name":"Second"}]},
            "data":{"mode":"queue","drawn":[],"queue":[],"served":["old"],"current":""}}
            """);
        await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Upload, device), input, Token));
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var first = await db.LessonParticipants.AsNoTracking().SingleAsync(p => p.Position == 0, Token);
        await db.Database.ExecuteSqlRawAsync("UPDATE LessonParticipants SET SourceIdCipher=zeroblob(40) WHERE Position=1", Token);
        var change = new { tool = "losik", first.LessonId, participantId = first.RowId, absent = false };
        var request = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 1, change);
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/attendance", request));
        var delta = await SyncJsonAsync(client.GetAsync(TeachingQuery(id, device) + "&after=1", Token));
        Assert.Empty(delta.GetProperty("participants").EnumerateArray());
        var roster = delta.GetProperty("lessons")[0].GetProperty("value").GetProperty("roster");
        Assert.Equal("other", Assert.Single(roster.GetProperty("excluded").EnumerateArray()).GetString());
        Assert.Equal("p", delta.GetProperty("draws")[0].GetProperty("value").GetProperty("queue")[0].GetString());
        Assert.Equal(first.AttendanceCipher, (await db.LessonParticipants.SingleAsync(p => p.Position == 0, Token)).AttendanceCipher);
        await db.Database.ExecuteSqlRawAsync("UPDATE Lessons SET ExcludedCipher=zeroblob(40) WHERE ExcludedCipher IS NOT NULL", Token);
        using var failed = await SendTeachingAsync(client, "lessons/attendance", request with
        {
            MutationId = Guid.NewGuid(),
            BaseCursor = 2,
            Change = change with { absent = true },
        });
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        Assert.Equal(2, (await db.Workspaces.SingleAsync(Token)).Cursor);
        Assert.Equal(2, await db.MutationReceipts.CountAsync(Token));
    }

    [Fact]
    public async Task StaleLessonBlocksAttendanceAndConfirmedChangePreservesGameLineupsAsync()
    {
        var (id, device, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var player = await db.LessonParticipants.FirstAsync(p => p.Tool == LessonTool.Gramy, Token);
        var match = await db.GameMatches.AsNoTracking().FirstAsync(m => m.LessonId == player.LessonId && m.Done == true, Token);
        var change = new { tool = "gramy", player.LessonId, participantId = player.RowId, absent = true };
        var request = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 1, change);
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/rename", request with
        {
            MutationId = Guid.NewGuid(),
            Change = new { change.tool, player.LessonId, name = "Renamed" },
        }));
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/attendance", request), HttpStatusCode.Conflict);
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/attendance", request with { BaseCursor = 2, ExpectedRevision = 2 }), HttpStatusCode.Conflict);
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/attendance", request with { BaseCursor = 2 }));
        var updated = await ReadSnapshotAsync(db);
        var source = updated.Participants.Single(p => p.Key.RowId == player.RowId).Value!.Id;
        Assert.Equal([source], updated.Lessons.Single(l => l.Key.LessonId == player.LessonId).Value!.Roster!.Excluded);
        Assert.All(updated.Matches, m => Assert.Equal(1, m.Revision));
        Assert.Equal(match.LineupCipher, (await db.GameMatches.SingleAsync(m => m.RowId == match.RowId, Token)).LineupCipher);
    }

    [Theory]
    [InlineData("losik")]
    [InlineData("sklady")]
    [InlineData("gramy")]
    public async Task AmbiguousLegacyAttendanceLeavesQueueAndReceiptUntouchedWithoutReadingSiblingAsync(string tool)
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = await DeviceIdAsync(client);
        var input = TeachingData(id);
        var index = Array.FindIndex(input.Documents, d => d.Key == tool + ":initial");
        const string roster = """
            "roster":{"classId":"a","label":"A","excluded":[],
            "students":[{"id":"p","name":"First"},{"id":"p","name":"Second"}]},
            """;
        var original = input.Documents[index];
        input.Documents[index] = original with { Contents = original.Contents.Replace("\"data\":", roster + "\"data\":") };
        await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Upload, device), input, Token));
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var data = await ReadSnapshotAsync(db);
        Assert.Equal(["First", "Second"], data.Participants.Select(p => p.Value!.Name));
        var first = data.Participants[0].Key;
        var before = await db.DrawStates.AsNoTracking().SingleAsync(Token);
        await db.Database.ExecuteSqlRawAsync("UPDATE LessonParticipants SET SourceIdCipher=zeroblob(40) WHERE Position=1", Token);
        var request = new TeachingRequest(id, device, Guid.NewGuid(), 0, 1, 1,
            new { tool, first.LessonId, participantId = first.RowId, absent = true });
        await SyncJsonAsync(SendTeachingAsync(client, "lessons/attendance", request), HttpStatusCode.Conflict);
        Assert.Equal(before.ProgressCipher, (await db.DrawStates.SingleAsync(Token)).ProgressCipher);
        Assert.All(await db.LessonParticipants.ToListAsync(Token), p => Assert.Equal(1, p.Revision));
        Assert.Equal(1, await db.MutationReceipts.CountAsync(Token));
        Assert.Equal(1, (await db.Workspaces.SingleAsync(Token)).Cursor);
    }
}
