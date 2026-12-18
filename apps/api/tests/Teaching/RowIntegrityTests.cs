using System.Net;
using System.Net.Http.Json;
using Klasownia.Api.Tests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.ClassRequests;
using static Klasownia.Api.Tests.Support.SyncRequests;

namespace Klasownia.Api.Tests.Teaching;

public sealed class RowIntegrityTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task TeachingDeleteAuthenticatesClassAndEveryLiveChildBeforeStampingAsync(bool parent)
    {
        var (workspaceId, deviceId, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var classId = (await db.Classes.AsNoTracking().SingleAsync(Token)).RowId;
        if (parent)
        {
            await db.Database.ExecuteSqlRawAsync("UPDATE Classes SET SourceIdCipher = zeroblob(40)", Token);
        }
        else
        {
            await db.Database.ExecuteSqlRawAsync("UPDATE ClassPupils SET NameCipher = zeroblob(40) WHERE Position=1", Token);
        }
        using var denied = await client.PostAsJsonAsync(ClassDelete, new
        {
            workspaceId,
            deviceId,
            classId,
            generation = 0,
            mutationId = Guid.NewGuid(),
            expectedRevision = 1,
            baseCursor = 1,
        }, Token);
        Assert.Equal(HttpStatusCode.InternalServerError, denied.StatusCode);
        Assert.Equal(1, (await db.Workspaces.SingleAsync(Token)).Cursor);
        Assert.Equal(1, await db.MutationReceipts.CountAsync(Token));
        Assert.Null((await db.Classes.SingleAsync(Token)).Audit.DeletedUtc);
        Assert.All(await db.ClassPupils.ToArrayAsync(Token), r => Assert.Null(r.Audit.DeletedUtc));
    }

    [Fact]
    public async Task TeachingEditsAndDeltaSkipDamagedUnrelatedCellsAndRefuseSwappedTargetsAsync()
    {
        var (id, device, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var snapshot = await ReadSnapshotAsync(db);
        var match = snapshot.Matches.First().Key;
        var task = snapshot.Tasks.First().Key;
        var participant = snapshot.Participants.First().Key;
        var team = snapshot.Teams.First().Key;
        var draw = snapshot.Draws.First().Key;
        var damaged = await db.GameMatches.AsNoTracking().FirstAsync(m => m.RowId != match.RowId && m.Started == true, Token);
        var swap = await db.GameMatches.AsNoTracking().FirstAsync(m => m.RowId != damaged.RowId, Token);
        await db.Database.ExecuteSqlAsync($"UPDATE GameMatches SET ScoreCipher={swap.ScoreCipher} WHERE RowId={damaged.RowId}", Token);
        await db.Database.ExecuteSqlRawAsync("UPDATE Classes SET NameCipher=zeroblob(40)", Token);
        await db.Database.ExecuteSqlAsync($"UPDATE CabinetTasks SET UrlCipher=zeroblob(40) WHERE RowId<>{task.RowId}", Token);
        await db.Database.ExecuteSqlAsync($"UPDATE LessonParticipants SET NameCipher=zeroblob(40) WHERE RowId<>{participant.RowId}", Token);
        await db.Database.ExecuteSqlAsync($"UPDATE Teams SET NameCipher=zeroblob(40) WHERE RowId<>{team.RowId}", Token);
        await db.Database.ExecuteSqlAsync($"UPDATE DrawStates SET ProgressCipher=zeroblob(40) WHERE LessonId<>{draw.LessonId}", Token);
        await PostAsync("gramy/score", new { match.LessonId, match.ScheduleId, matchId = match.RowId, side = 0, delta = 1 });
        await PostAsync("ocenomat/rename-task", new { task.SetId, taskId = task.RowId, title = "New" });
        await PostAsync("lessons/rename-participant", new
        {
            tool = participant.Tool.ToString().ToLowerInvariant(),
            participant.LessonId,
            participantId = participant.RowId,
            name = "New"
        });
        await PostAsync("teams/rename", new { tool = team.Tool.ToString().ToLowerInvariant(), team.LessonId, teamId = team.RowId, name = "New" });
        await PostAsync("losik/draw", new
        {
            draw.LessonId,
            progress = new
            {
                mode = "single",
                current = "",
                drawn = Array.Empty<string>(),
                queue = Array.Empty<string>(),
                served = Array.Empty<string>()
            }
        });
        await PostAsync("cyk/command", new { action = "reset" });
        var url = $"{TeachingPath}?workspaceId={id}&deviceId={device}&generation=0";
        var changes = await SyncJsonAsync(client.GetAsync(url + "&after=1", Token));
        Assert.Equal(7, changes.GetProperty("cursor").GetInt64());
        foreach (var table in new[] { "matches", "tasks", "participants", "teams", "draws", "timers" })
        {
            Assert.Single(changes.GetProperty(table).EnumerateArray());
        }
        Assert.Empty(changes.GetProperty("lessons").EnumerateArray());
        await PostAsync("gramy/score", new { damaged.LessonId, damaged.ScheduleId, matchId = damaged.RowId, side = 1, delta = 1 }, HttpStatusCode.InternalServerError);
        using var failed = await client.GetAsync(url, Token);
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        Assert.Equal(7, await db.MutationReceipts.CountAsync(Token));
        Assert.Equal(7, (await db.Workspaces.SingleAsync(Token)).Cursor);

        async Task PostAsync(string path, object change, HttpStatusCode status = HttpStatusCode.OK)
        {
            using var response = await SendTeachingAsync(client, path, new(id, device, Guid.NewGuid(), 0, 1, 1, change));
            Assert.Equal(status, response.StatusCode);
        }
    }

    [Fact]
    public async Task TeachingForeignKeysRejectCrossSetAssignmentsAndCrossWorkspaceParticipantsAsync()
    {
        var (id, _, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        var other = await _app.CreateWorkspaceAsync();
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var box = await db.CabinetBoxes.AsNoTracking().FirstAsync(Token);
        var task = await db.CabinetTasks.AsNoTracking().SingleAsync(t => t.SetId != box.SetId, Token);
        var error = await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => db.Database.ExecuteSqlAsync(
            $"UPDATE CabinetBoxes SET TaskId = {task.RowId} WHERE SetId = {box.SetId}", Token));
        Assert.Equal(787, error.SqliteExtendedErrorCode);
        var otherError = await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => db.Database.ExecuteSqlAsync(
            $"UPDATE LessonParticipants SET WorkspaceId = {other} WHERE WorkspaceId = {id}", Token));
        Assert.Equal(787, otherError.SqliteExtendedErrorCode);
    }
}
