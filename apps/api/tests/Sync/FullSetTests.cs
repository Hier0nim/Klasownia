using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Klasownia.Api.Tests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.ClassRequests;
using static Klasownia.Api.Tests.Support.SaveData;
using static Klasownia.Api.Tests.Support.SyncRequests;

namespace Klasownia.Api.Tests.Sync;

public sealed class FullSetTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Fact]
    public async Task RestoreReplacesOnlyTeachingRowsAndReplaysOriginalResultsAfterRestartAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        var cookie = await _app.IssueAsync(id);
        using var first = _app.Client(cookie);
        first.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(first));
        using var second = await _app.SyncClientAsync(id);
        var upload = TeachingData(id, classes: 513);
        var firstId = await DeviceIdAsync(first);
        var secondId = await DeviceIdAsync(second);
        var uploaded = await SyncJsonAsync(first.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(first)), upload, Token));
        Assert.Equal(0, uploaded.GetProperty("generation").GetInt64());
        Assert.Equal(1, uploaded.GetProperty("cursor").GetInt64());
        var old = await SyncJsonAsync(second.GetAsync(TeachingQuery(id, secondId), Token));
        Assert.Equal(513, old.GetProperty("classes").GetArrayLength());
        await SyncJsonAsync(second.PostAsJsonAsync(ClassDelete, new
        {
            workspaceId = id,
            deviceId = secondId,
            mutationId = Guid.NewGuid(),
            generation = 0,
            baseCursor = 1,
            expectedRevision = 1,
            classId = old.GetProperty("classes")[1].GetProperty("key"),
        }, Token));
        var restore = TeachingData(id, 2, classes: 1);
        JsonElement restored;
        await using (var scope = _app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            var before = await db.Workspaces.SingleAsync(Token);
            before.EmailHash = [1, 2, 3];
            before.RecoveryKeyHash = [4, 5, 6];
            await db.SaveChangesAsync(Token);
            var devices = await db.DeviceSessions.Select(d => d.Id).OrderBy(d => d).ToArrayAsync(Token);
            restored = await SyncJsonAsync(first.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(first)), restore, Token));
            Assert.Equal(restore.MutationId, restored.GetProperty("mutationId").GetGuid());
            Assert.Equal(1, restored.GetProperty("generation").GetInt64());
            Assert.Equal(3, restored.GetProperty("cursor").GetInt64());
            var after = await db.Workspaces.AsNoTracking().SingleAsync(Token);
            Assert.Equal(before.Id, after.Id);
            Assert.Equal(before.CreatedAt, after.CreatedAt);
            Assert.Equal(before.EmailHash, after.EmailHash);
            Assert.Equal(before.RecoveryKeyHash, after.RecoveryKeyHash);
            Assert.NotNull(before.WrappedKey);
            Assert.Equal(before.WrappedKey, after.WrappedKey);
            Assert.Equal(devices, await db.DeviceSessions.Select(d => d.Id).OrderBy(d => d).ToArrayAsync(Token));
            var encrypted = await db.Classes.SingleAsync(Token);
            Assert.DoesNotContain("Synthetic", Encoding.UTF8.GetString(encrypted.NameCipher!));
            _app.AssertNotLogged("Synthetic ę");
        }
        var full = await SyncJsonAsync(second.GetAsync(TeachingQuery(id, secondId, 1), Token));
        var row = Assert.Single(full.GetProperty("classes").EnumerateArray());
        Assert.Equal(3, row.GetProperty("revision").GetInt64());
        Assert.Equal("Synthetic ę", row.GetProperty("value").GetProperty("name").GetString());
        await SyncJsonAsync(second.GetAsync(TeachingQuery(id, secondId), Token), HttpStatusCode.Conflict);
        await SyncJsonAsync(second.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(second)), TeachingData(id, 3, 1), Token));
        await _app.RestartAsync();
        using var retry = _app.Client(cookie);
        retry.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(retry));
        var repeat = await SyncJsonAsync(retry.PostAsJsonAsync(Transfer(Restore, firstId), restore, Token));
        Assert.Equal(restored.GetRawText(), repeat.GetRawText());
        var stale = await SyncJsonAsync(retry.PostAsJsonAsync(Transfer(Upload, firstId), upload, Token), HttpStatusCode.Conflict);
        Assert.Equal("generationChanged", stale.GetProperty("code").GetString());
        var latest = await SyncJsonAsync(retry.GetAsync(TeachingQuery(id, firstId, 2), Token));
        Assert.Equal(4, latest.GetProperty("cursor").GetInt64());
        Assert.Empty(latest.GetProperty("classes").EnumerateArray());
    }

    [Theory]
    [InlineData(Upload)]
    [InlineData(Restore)]
    public async Task CompetingFullSetsCommitOnceAsync(string route)
    {
        var id = await _app.CreateWorkspaceAsync();
        using var first = await _app.SyncClientAsync(id);
        using var second = await _app.SyncClientAsync(id);
        var sets = new[] { TeachingData(id, classes: 1), TeachingData(id, classes: 2) };
        var firstId = await DeviceIdAsync(first);
        var secondId = await DeviceIdAsync(second);
        var replies = await Task.WhenAll(first.PostAsJsonAsync(Transfer(route, firstId), sets[0], Token),
            second.PostAsJsonAsync(Transfer(route, secondId), sets[1], Token));
        using var accepted = Assert.Single(replies, r => r.IsSuccessStatusCode);
        using var rejected = Assert.Single(replies, r => r.StatusCode == HttpStatusCode.Conflict);
        var full = await SyncJsonAsync(first.GetAsync(TeachingQuery(id, firstId, route == Upload ? 0 : 1), Token));
        Assert.Equal(1, full.GetProperty("cursor").GetInt64());
        Assert.Equal(Array.IndexOf(replies, accepted) + 1, full.GetProperty("classes").GetArrayLength());
    }

    [Fact]
    public async Task EmptyAfterDeletionIsNotPristineAndAnyInterveningWriteInvalidatesConfirmationAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var first = await _app.SyncClientAsync(id);
        using var second = await _app.SyncClientAsync(id);
        var set = TeachingData(id);
        var deviceId = await InitializeTeachingAsync(second, id);
        var body = ClassBody(id, deviceId, Guid.NewGuid());
        await SyncJsonAsync(PostClassAsync(second, body));
        await SyncJsonAsync(second.PostAsJsonAsync(ClassDelete, new
        {
            workspaceId = id,
            deviceId,
            mutationId = Guid.NewGuid(),
            generation = 0,
            baseCursor = 2,
            expectedRevision = 2,
            classId = JsonElement.Parse(body).GetProperty("classId"),
        }, Token));
        var changed = await SyncJsonAsync(first.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(first)), set, Token), HttpStatusCode.Conflict);
        Assert.Equal("headChanged", changed.GetProperty("code").GetString());
        var confirmed = set with { BaseCursor = 3 };
        var denied = await SyncJsonAsync(first.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(first)), confirmed, Token), HttpStatusCode.Conflict);
        Assert.Equal("workspaceNotPristine", denied.GetProperty("code").GetString());
        await SyncJsonAsync(first.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(first)), confirmed, Token));
        var stale = await SyncJsonAsync(second.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(second)), TeachingData(id, 4), Token), HttpStatusCode.Conflict);
        Assert.Equal("generationChanged", stale.GetProperty("code").GetString());
        await SyncJsonAsync(PostClassAsync(second, body), HttpStatusCode.Conflict);
        var head = await SyncJsonAsync(first.GetAsync(SyncPath, Token));
        Assert.Equal(4, head.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task ReceiptCannotSwitchWorkspaceOperationOrPayloadAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var first = await _app.SyncClientAsync(id);
        using var other = await _app.SyncClientAsync(await _app.CreateWorkspaceAsync());
        var set = TeachingData(id);
        await SyncJsonAsync(first.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(first)), set, Token));
        var denied = await SyncJsonAsync(other.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(other)), set, Token), HttpStatusCode.Conflict);
        Assert.Equal("workspaceChanged", denied.GetProperty("code").GetString());
        var ordinary = ClassBody(id, await DeviceIdAsync(first), set.MutationId);
        await ReusedAsync(PostClassAsync(first, ordinary));
        await ReusedAsync(first.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(first)), set, Token));
        var restore = TeachingData(id, 1);
        await SyncJsonAsync(first.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(first)), restore, Token));
        await ReusedAsync(first.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(first)), restore with { BaseCursor = 2 }, Token));
        await ReusedAsync(first.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(first)), restore with { Documents = TeachingData(id, classes: 1).Documents }, Token));
        var head = await SyncJsonAsync(first.GetAsync(SyncPath, Token));
        Assert.Equal(2, head.GetProperty("cursor").GetInt64());

        static async Task ReusedAsync(Task<HttpResponseMessage> request)
        {
            var error = await SyncJsonAsync(request, HttpStatusCode.Conflict);
            Assert.Equal("mutationIdReused", error.GetProperty("code").GetString());
        }
    }

    [Fact]
    public async Task TeamDestinationIsAnOptionalNavigationHintNotARequiredDocumentAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var data = TeachingData(id);
        data.Documents[0] = new("index", """{"classes":[],"machines":[],"activeId":null,"sources":{},"teamDestination":"former-draft"}""");
        await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(client)), data, Token));
        var full = await SyncJsonAsync(client.GetAsync(TeachingQuery(id, await DeviceIdAsync(client)), Token));
        var index = Assert.Single(full.GetProperty("layouts").EnumerateArray());
        Assert.Equal("former-draft", index.GetProperty("value").GetProperty("teamDestination").GetString());
    }

    [Fact]
    public async Task InvalidCompleteSetsLeavePreviousGenerationAndReceiptsIntactAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(client)), TeachingData(id), Token));
        var set = TeachingData(id, 1, classes: 1);
        var docs = set.Documents;
        Row[] Index(string contents) => [new("index", contents), .. docs[1..]];
        foreach (var invalid in new Row[][]
        {
            [], [null!], [new("timer", null!)], docs[1..], docs[..^1], [docs[0], .. docs[2..]], [.. docs[..2], .. docs[3..]],
            [.. docs, docs[1]], [.. docs, new("theme", "{}")], [.. docs, new("class:b", """{"id":"b","name":"","students":[]}""")],
            [.. docs[..^1], docs[^1] with { Version = 2 }], [.. docs[..^1], docs[^1] with { Contents = "{}" }],
            [.. docs[..^1], docs[^1] with { Contents = """{"id":"b","name":"","students":[]}""" }],
            Index("not-json"), Index("""{"classes":[],"constructor":{}}"""),
            Index("""{"classes":["legacy:1"],"machines":[],"activeId":null,"sources":{},"theme":"dark"}"""),
            Index("""{"classes":["legacy:1"],"machines":[],"activeId":"x","sources":{}}"""),
            Index("""{"classes":["legacy:1","legacy:1"],"machines":[],"activeId":null,"sources":{}}"""),
            Index("""{"classes":["legacy:1"],"machines":[],"activeId":null,"sources":{},"lockerSessions":["x"]}"""),
            Index("""{"classes":["legacy:1"],"machines":[],"activeId":null,"sources":{},"activities":{"losik":{"active":"initial","saved":["initial"]}}}"""),
            Index("""{"classes":["legacy:1"],"machines":[],"activeId":null,"sources":{},"activities":{"gramy":{"active":"missing","saved":[]}}}"""),
            Index("""{"classes":["legacy:1"],"machines":[],"activeId":null,"sources":{},"sources":{}}"""),
            Index("""{"classes":["\ud800"],"machines":[],"activeId":null,"sources":{}}"""),
        })
        {
            using var response = await client.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(client)), set with { Documents = invalid }, Token);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }
        foreach (var invalid in new object[]
        {
            new { set.WorkspaceId, set.MutationId, set.Generation, set.Documents },
            new { set.WorkspaceId, set.MutationId, set.BaseCursor, set.Documents },
            set with { Generation = -1 }, set with { BaseCursor = 2 }, set with { BaseCursor = 9_007_199_254_740_992 },
            set with { MutationId = Guid.Empty }, set with { Documents = null! },
        })
        {
            using var response = await client.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(client)), invalid, Token);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }
        var old = await SyncJsonAsync(client.GetAsync(TeachingQuery(id, await DeviceIdAsync(client)), Token));
        Assert.Equal(1, old.GetProperty("cursor").GetInt64());
        Assert.Single(old.GetProperty("timers").EnumerateArray());
        await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(client)), set, Token));
    }

    [Theory]
    [InlineData(Upload)]
    [InlineData(Restore)]
    public async Task BrowserLossySetsCannotReplaceDataOrClaimAReceiptAsync(string route)
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = await DeviceIdAsync(client);
        if (route == Restore)
        {
            await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Upload, device), TeachingData(id, classes: 1), Token));
        }
        var before = await SyncJsonAsync(client.GetAsync(TeachingQuery(id, device), Token));
        var set = TeachingData(id, before.GetProperty("cursor").GetInt64());
        var docs = set.Documents;
        Row[] Library(int count, string locker, string? implicitTool = null)
        {
            var ids = new[] { locker }.Concat(Enumerable.Range(1, count - 1).Select(i => i.ToString())).ToArray();
            var activities = new[] { "losik", "sklady", "gramy" }.Where(tool => tool != implicitTool)
                .ToDictionary(tool => tool, _ => new { active = "initial", saved = Array.Empty<string>() });
            var index = JsonSerializer.Serialize(new
            {
                classes = Array.Empty<string>(),
                machines = ids,
                activeId = ids[0],
                sources = new { },
                lockerSessions = new[] { locker },
                activities,
            });
            return
            [
                new("index", index), docs[1],
                .. docs[2..].Select(d => d with { Contents = d.Contents.Replace("\"name\":\"\"", "\"name\":\"Named\"") }),
                new($"locker:{locker}", $$"""{"roundId":"box-{{locker}}","rosterKey":"g","students":[],"mode":"single","drawn":[],"queue":[],"served":[],"current":""}"""),
                .. ids.Select(key => new Row($"cabinet:{key}", JsonSerializer.Serialize(new
                {
                    id = key,
                    name = "A",
                    color = 0,
                    tasks = new[] { new { id = $"task-{key}", title = "Task", url = "https://example.org/" } },
                    round = new { number = 1, boxes = new[] { new { id = $"box-{key}", taskId = $"task-{key}", opened = false } } },
                }))),
            ];
        }
        // Each case changes one condition of the control sent below with the same mutation ID.
        foreach (var invalid in new[]
        {
            Library(31, "ok"), Library(30, "constructor"), Library(30, "prototype"), Library(30, "__proto__"),
            Library(30, "ok", "losik"), Library(30, "ok", "sklady"), Library(30, "ok", "gramy"),
        })
        {
            using var response = await client.PostAsJsonAsync(Transfer(route, device), set with { Documents = invalid }, Token);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            var after = await SyncJsonAsync(client.GetAsync(TeachingQuery(id, device), Token));
            Assert.Equal(before.GetRawText(), after.GetRawText());
        }
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.False(await db.MutationReceipts.AnyAsync(r => r.MutationId == set.MutationId, Token));
        var corrected = set with { Documents = Library(30, "ok") };
        var saved = await SyncJsonAsync(client.PostAsJsonAsync(Transfer(route, device), corrected, Token));
        Assert.Equal(set.BaseCursor + 1, saved.GetProperty("cursor").GetInt64());
        Assert.Equal(route == Restore ? 1 : 0, saved.GetProperty("generation").GetInt64());
    }

    [Fact]
    public async Task RestoreRollbackIncludesEarlierFlushesAndRemovedRowsAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(client)), TeachingData(id), Token));
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.Database.ExecuteSqlRawAsync("""
            CREATE TRIGGER rejectLast BEFORE INSERT ON Classes WHEN NEW.Position = 512
            BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END;
            """, Token);
        var restore = TeachingData(id, 1, classes: 513);
        using var failed = await client.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(client)), restore, Token);
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        var old = await SyncJsonAsync(client.GetAsync(TeachingQuery(id, await DeviceIdAsync(client)), Token));
        Assert.Equal(1, old.GetProperty("cursor").GetInt64());
        Assert.Single(old.GetProperty("timers").EnumerateArray());
        Assert.False(await db.MutationReceipts.AnyAsync(r => r.MutationId == restore.MutationId, Token));
        await db.Database.ExecuteSqlRawAsync("DROP TRIGGER rejectLast;", Token);
        await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Restore, await DeviceIdAsync(client)), restore, Token));
    }

    [Fact]
    public async Task CorruptLastTimerFieldBlocksRestoreBeforeReplacingAnyRowsAsync()
    {
        var (id, device, signed) = await _app.StartTeachingAsync();
        using var client = signed;
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var before = await db.Classes.AsNoTracking().SingleAsync(Token);
        await db.Database.ExecuteSqlRawAsync("UPDATE LessonTimers SET ClockExtensionsCipher=zeroblob(40)", Token);
        var request = TeachingData(id, 1);
        using var failed = await client.PostAsJsonAsync(Transfer(Restore, device), request, Token);
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        var workspace = await db.Workspaces.SingleAsync(Token);
        Assert.Equal(0, workspace.Generation);
        Assert.Equal(1, workspace.Cursor);
        Assert.Equal(1, await db.MutationReceipts.CountAsync(Token));
        Assert.Equal(before.NameCipher, (await db.Classes.SingleAsync(Token)).NameCipher);
        Assert.Equal(6, await db.GameMatches.CountAsync(Token));
    }
}
