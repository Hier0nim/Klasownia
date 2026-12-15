using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Timeouts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Klasownia.Api.Tests;

public sealed partial class DeviceSessionTests
{
    private const string Upload = Sync + "/initial-upload";
    private const string Restore = Sync + "/restore";
    private sealed record Row(string Key, string Contents, int Version = 1);
    private sealed record Snapshot(Guid WorkspaceId, Guid MutationId, long Generation, long BaseCursor, Row[] Documents);

    private static Snapshot TeachingData(Guid workspaceId, long cursor = 0, long generation = 0, int classes = 0)
    {
        var ids = Enumerable.Range(1, classes).Select(i => $"legacy:{i}").ToArray();
        var index = JsonSerializer.Serialize(new { classes = ids, machines = Array.Empty<string>(), activeId = (string?)null, sources = new { } });
        return new(workspaceId, Guid.NewGuid(), generation, cursor,
        [
            new("index", index),
            new("timer", """{"mode":"single","work":5,"workSeconds":0,"rest":1,"restSeconds":0,"rounds":3,"round":1,"phase":"work","clock":{"seconds":300,"left":300,"ends":0}}"""),
            new("losik:initial", """{"id":"initial","name":"","data":{"mode":"single","drawn":[],"queue":[],"served":[],"current":""}}"""),
            new("sklady:initial", """{"id":"initial","name":"","data":{"mode":"count","count":4,"size":2,"teams":[],"locked":[]}}"""),
            new("gramy:initial", """{"id":"initial","name":"","data":{"teams":[],"matches":[],"courts":1,"duration":30,"minutes":4,"change":1,"score":true,"stage":"setup"}}"""),
            .. ids.Select(id => new Row($"class:{id}", JsonSerializer.Serialize(new { id, name = "Synthetic ę", students = Array.Empty<object>() }))),
        ]);
    }

    private sealed class StalledUpload : MemoryStream
    {
        public TaskCompletionSource<CancellationToken> Reading { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            Reading.TrySetResult(cancellationToken);
            await Task.Delay(Timeout.Infinite, cancellationToken);
            return 0;
        }
    }

    private Task<HttpContext> HoldUploadAsync(StalledUpload body, CookieContainer cookies, string csrf,
        CancellationToken cancellationToken) => _factory.Server.SendAsync(context =>
    {
        var request = context.Request;
        request.Method = "POST";
        request.Path = Upload;
        request.Scheme = Api.Scheme;
        request.Host = new HostString(Api.Host);
        request.Headers.Origin = WebOrigin;
        request.Headers.Cookie = cookies.GetCookieHeader(Api);
        request.Headers[CsrfHeader] = csrf;
        request.ContentType = "application/json";
        request.Body = body;
    }, cancellationToken);

    [Fact]
    public async Task StalledUploadAllowsUnrelatedSaveAndQueuedRequestCanTimeOutAsync()
    {
        var id = await CreateWorkspaceAsync();
        var other = await CreateWorkspaceAsync();
        using var writer = await SyncClientAsync(other);
        var cookies = new CookieContainer();
        using var client = Client(await IssueAsync(id), cookies);
        var csrf = await CsrfAsync(client);
        client.DefaultRequestHeaders.Add(CsrfHeader, csrf);
        var upload = TeachingData(id);
        using var stalled = new StalledUpload();
        using var disconnect = CancellationTokenSource.CreateLinkedTokenSource(Token);
        var held = HoldUploadAsync(stalled, cookies, csrf, disconnect.Token);
        try
        {
            await stalled.Reading.Task.WaitAsync(TimeSpan.FromSeconds(5), Token);
            var save = await SyncJsonAsync(writer.PostAsJsonAsync(Mutations, Replace(other), Token))
                .WaitAsync(TimeSpan.FromSeconds(5), Token);
            Assert.Equal(1, save.GetProperty("cursor").GetInt64());
            var options = _factory.Services.GetRequiredService<IOptionsMonitor<RequestTimeoutOptions>>().CurrentValue;
            var original = options.Policies["sync"];
            options.AddPolicy("sync", TimeSpan.FromMilliseconds(250));
            using var queued = await client.PostAsJsonAsync(Upload, upload, Token).WaitAsync(TimeSpan.FromSeconds(5), Token);
            Assert.Equal(HttpStatusCode.GatewayTimeout, queued.StatusCode);
            Assert.False(held.IsCompleted);
            options.AddPolicy("sync", original);
        }
        finally
        {
            await disconnect.CancelAsync();
        }
        await held.WaitAsync(TimeSpan.FromSeconds(5), Token);
        Assert.True((await stalled.Reading.Task).IsCancellationRequested);
        var accepted = await SyncJsonAsync(client.PostAsJsonAsync(Upload, upload, Token));
        Assert.Equal(1, accepted.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task ActiveUploadTimeoutReleasesPermitWithoutChangingWorkspaceAsync()
    {
        var id = await CreateWorkspaceAsync();
        var cookies = new CookieContainer();
        using var client = Client(await IssueAsync(id), cookies);
        var csrf = await CsrfAsync(client);
        client.DefaultRequestHeaders.Add(CsrfHeader, csrf);
        var options = _factory.Services.GetRequiredService<IOptionsMonitor<RequestTimeoutOptions>>().CurrentValue;
        var original = options.Policies["sync"];
        options.AddPolicy("sync", TimeSpan.FromMilliseconds(250));
        using var body = new StalledUpload();
        var timedOut = await HoldUploadAsync(body, cookies, csrf, Token).WaitAsync(TimeSpan.FromSeconds(5), Token);
        Assert.True(body.Reading.Task.IsCompleted);
        Assert.Equal(StatusCodes.Status504GatewayTimeout, timedOut.Response.StatusCode);
        options.AddPolicy("sync", original);
        var accepted = await SyncJsonAsync(client.PostAsJsonAsync(Upload, TeachingData(id), Token));
        Assert.Equal(1, accepted.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task RestoreReplacesOnlyTeachingRowsAndReplaysOriginalResultsAfterRestartAsync()
    {
        var id = await CreateWorkspaceAsync();
        var cookie = await IssueAsync(id);
        using var first = Client(cookie);
        first.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(first));
        using var second = await SyncClientAsync(id);
        var upload = TeachingData(id, classes: 513);
        var uploaded = await SyncJsonAsync(first.PostAsJsonAsync(Upload, upload, Token));
        Assert.Equal(0, uploaded.GetProperty("generation").GetInt64());
        Assert.Equal(1, uploaded.GetProperty("cursor").GetInt64());
        var old = await SyncJsonAsync(second.GetAsync(Documents(id), Token));
        Assert.Equal(upload.Documents.Length, old.GetProperty("documents").GetArrayLength());
        await SyncJsonAsync(second.PostAsJsonAsync(Mutations, Batch(id, 1, new Removal("class:legacy:2", 1)), Token));
        var restore = TeachingData(id, 2, classes: 1);
        JsonElement restored;
        await using (var scope = _factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            var before = await db.Workspaces.SingleAsync(Token);
            before.EmailHash = [1, 2, 3];
            before.RecoveryKeyHash = [4, 5, 6];
            await db.SaveChangesAsync(Token);
            var devices = await db.DeviceSessions.Select(d => d.Id).OrderBy(d => d).ToArrayAsync(Token);
            restored = await SyncJsonAsync(first.PostAsJsonAsync(Restore, restore, Token));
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
            Assert.Equal(restore.Documents.Length, await db.Documents.CountAsync(Token));
            var encrypted = await db.Documents.SingleAsync(d => d.Key == "class:legacy:1", Token);
            Assert.DoesNotContain("Synthetic", Encoding.UTF8.GetString(encrypted.Ciphertext));
            AssertNotLogged("Synthetic ę");
        }
        var full = await SyncJsonAsync(second.GetAsync(Documents(id, 1), Token));
        var rows = full.GetProperty("documents").EnumerateArray().ToDictionary(r => r.GetProperty("key").GetString()!);
        foreach (var row in restore.Documents)
        {
            Assert.Equal(3, rows[row.Key].GetProperty("revision").GetInt64());
            Assert.Equal(row.Contents, rows[row.Key].GetProperty("contents").GetString());
        }
        await SyncJsonAsync(second.GetAsync(Documents(id), Token), HttpStatusCode.Conflict);
        await SyncJsonAsync(second.PostAsJsonAsync(Restore, TeachingData(id, 3, 1), Token));
        await _factory.DisposeAsync();
        _factory = CreateFactory();
        using var retry = Client(cookie);
        retry.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(retry));
        var repeat = await SyncJsonAsync(retry.PostAsJsonAsync(Restore, restore, Token));
        Assert.Equal(restored.GetRawText(), repeat.GetRawText());
        var firstRepeat = await SyncJsonAsync(retry.PostAsJsonAsync(Upload, upload, Token));
        Assert.Equal(uploaded.GetRawText(), firstRepeat.GetRawText());
        var latest = await SyncJsonAsync(retry.GetAsync(Documents(id, 2), Token));
        Assert.Equal(4, latest.GetProperty("cursor").GetInt64());
        Assert.Equal(5, latest.GetProperty("documents").GetArrayLength());
    }

    [Theory]
    [InlineData(Upload)]
    [InlineData(Restore)]
    public async Task CompetingFullSetsCommitOnceAsync(string route)
    {
        var id = await CreateWorkspaceAsync();
        using var first = await SyncClientAsync(id);
        using var second = await SyncClientAsync(id);
        var sets = new[] { TeachingData(id, classes: 1), TeachingData(id, classes: 2) };
        var replies = await Task.WhenAll(first.PostAsJsonAsync(route, sets[0], Token), second.PostAsJsonAsync(route, sets[1], Token));
        using var accepted = Assert.Single(replies, r => r.IsSuccessStatusCode);
        using var rejected = Assert.Single(replies, r => r.StatusCode == HttpStatusCode.Conflict);
        var full = await SyncJsonAsync(first.GetAsync(Documents(id, route == Upload ? 0 : 1), Token));
        Assert.Equal(1, full.GetProperty("cursor").GetInt64());
        Assert.Equal(sets[Array.IndexOf(replies, accepted)].Documents.Length, full.GetProperty("documents").GetArrayLength());
    }

    [Fact]
    public async Task EmptyAfterDeletionIsNotPristineAndAnyInterveningWriteInvalidatesConfirmationAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var first = await SyncClientAsync(id);
        using var second = await SyncClientAsync(id);
        var set = TeachingData(id);
        await SyncJsonAsync(second.PostAsJsonAsync(Mutations, Replace(id), Token));
        await SyncJsonAsync(second.PostAsJsonAsync(Mutations, Batch(id, 1, new Removal("timer", 1)), Token));
        var changed = await SyncJsonAsync(first.PostAsJsonAsync(Restore, set, Token), HttpStatusCode.Conflict);
        Assert.Equal("headChanged", changed.GetProperty("code").GetString());
        var confirmed = set with { BaseCursor = 2 };
        var denied = await SyncJsonAsync(first.PostAsJsonAsync(Upload, confirmed, Token), HttpStatusCode.Conflict);
        Assert.Equal("workspaceNotPristine", denied.GetProperty("code").GetString());
        await SyncJsonAsync(first.PostAsJsonAsync(Restore, confirmed, Token));
        var stale = await SyncJsonAsync(second.PostAsJsonAsync(Restore, TeachingData(id, 3), Token), HttpStatusCode.Conflict);
        Assert.Equal("generationChanged", stale.GetProperty("code").GetString());
        await SyncJsonAsync(second.PostAsJsonAsync(Mutations, Replace(id, "class:other"), Token), HttpStatusCode.Conflict);
        var head = await SyncJsonAsync(first.GetAsync(Sync, Token));
        Assert.Equal(3, head.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task ReceiptCannotSwitchWorkspaceOperationOrPayloadAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var first = await SyncClientAsync(id);
        using var other = await SyncClientAsync(await CreateWorkspaceAsync());
        var set = TeachingData(id);
        await SyncJsonAsync(first.PostAsJsonAsync(Upload, set, Token));
        var denied = await SyncJsonAsync(other.PostAsJsonAsync(Upload, set, Token), HttpStatusCode.Conflict);
        Assert.Equal("workspaceChanged", denied.GetProperty("code").GetString());
        var ordinary = Replace(id, "class:another") with { MutationId = set.MutationId };
        await ReusedAsync(first.PostAsJsonAsync(Mutations, ordinary, Token));
        await ReusedAsync(first.PostAsJsonAsync(Restore, set, Token));
        var restore = TeachingData(id, 1);
        await SyncJsonAsync(first.PostAsJsonAsync(Restore, restore, Token));
        await ReusedAsync(first.PostAsJsonAsync(Restore, restore with { BaseCursor = 2 }, Token));
        await ReusedAsync(first.PostAsJsonAsync(Restore, restore with { Documents = TeachingData(id, classes: 1).Documents }, Token));
        var head = await SyncJsonAsync(first.GetAsync(Sync, Token));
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
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var data = TeachingData(id);
        data.Documents[0] = new("index", """{"classes":[],"machines":[],"activeId":null,"sources":{},"teamDestination":"former-draft"}""");
        await SyncJsonAsync(client.PostAsJsonAsync(Upload, data, Token));
        var full = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        var index = Assert.Single(full.GetProperty("documents").EnumerateArray(), d => d.GetProperty("key").GetString() == "index");
        Assert.Equal(data.Documents[0].Contents, index.GetProperty("contents").GetString());
    }

    [Fact]
    public async Task InvalidCompleteSetsLeavePreviousGenerationAndReceiptsIntactAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        await SyncJsonAsync(client.PostAsJsonAsync(Upload, TeachingData(id), Token));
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
            using var response = await client.PostAsJsonAsync(Restore, set with { Documents = invalid }, Token);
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
            using var response = await client.PostAsJsonAsync(Restore, invalid, Token);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }
        var old = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        Assert.Equal(1, old.GetProperty("cursor").GetInt64());
        Assert.Equal(5, old.GetProperty("documents").GetArrayLength());
        await SyncJsonAsync(client.PostAsJsonAsync(Restore, set, Token));
    }

    [Theory]
    [InlineData(Upload)]
    [InlineData(Restore)]
    public async Task BrowserLossySetsCannotReplaceDataOrClaimAReceiptAsync(string route)
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        if (route == Restore)
        {
            await SyncJsonAsync(client.PostAsJsonAsync(Upload, TeachingData(id, classes: 1), Token));
        }
        var before = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        var set = TeachingData(id, before.GetProperty("cursor").GetInt64());
        var docs = set.Documents;
        Row[] Library(int count, string locker, string? implicitTool = null)
        {
            var ids = Enumerable.Range(1, count).Select(i => i.ToString()).ToArray();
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
                new($"locker:{locker}", """{"roundId":"r","rosterKey":"g","students":[],"mode":"single","drawn":[],"queue":[],"served":[],"current":""}"""),
                .. ids.Select(key => new Row($"cabinet:{key}", $$"""{"id":"{{key}}","name":"A","color":0,"tasks":[],"round":null}""")),
            ];
        }
        foreach (var invalid in new[]
        {
            Library(31, "ok"), Library(1, "constructor"), Library(1, "prototype"), Library(1, "__proto__"),
            Library(1, "ok", "losik"), Library(1, "ok", "sklady"), Library(1, "ok", "gramy"),
        })
        {
            using var response = await client.PostAsJsonAsync(route, set with { Documents = invalid }, Token);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }
        var after = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        Assert.Equal(before.GetRawText(), after.GetRawText());
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.False(await db.MutationReceipts.AnyAsync(r => r.MutationId == set.MutationId, Token));
        var valid = set with { Documents = Library(30, "constructor:ok") };
        var saved = await SyncJsonAsync(client.PostAsJsonAsync(route, valid, Token));
        Assert.Equal(set.BaseCursor + 1, saved.GetProperty("cursor").GetInt64());
        Assert.Equal(route == Restore ? 1 : 0, saved.GetProperty("generation").GetInt64());
    }

    [Fact]
    public async Task RestoreRollbackIncludesEarlierFlushesAndRemovedRowsAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        await SyncJsonAsync(client.PostAsJsonAsync(Upload, TeachingData(id), Token));
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.Database.ExecuteSqlRawAsync("""
            CREATE TRIGGER rejectLast BEFORE INSERT ON Documents WHEN NEW.Key = 'class:legacy:513'
            BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END;
            """, Token);
        var restore = TeachingData(id, 1, classes: 513);
        using var failed = await client.PostAsJsonAsync(Restore, restore, Token);
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        var old = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        Assert.Equal(1, old.GetProperty("cursor").GetInt64());
        Assert.Equal(5, old.GetProperty("documents").GetArrayLength());
        Assert.False(await db.MutationReceipts.AnyAsync(r => r.MutationId == restore.MutationId, Token));
        await db.Database.ExecuteSqlRawAsync("DROP TRIGGER rejectLast;", Token);
        await SyncJsonAsync(client.PostAsJsonAsync(Restore, restore, Token));
    }

    [Fact]
    public async Task UnfinishedOversizedStringIsRejectedBeforeDeserializationCompletesAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var bytes = new byte[6 * FiveMiB + 100];
        var prefix = "{\"documents\":[{\"contents\":\""u8;
        prefix.CopyTo(bytes);
        for (var i = prefix.Length; i < bytes.Length; i += 2)
        {
            bytes[i] = (byte)'\\';
            if (i + 1 < bytes.Length)
            {
                bytes[i + 1] = (byte)'"';
            }
        }
        using var body = new ByteArrayContent(bytes);
        body.Headers.ContentType = new("application/json");
        using var rejected = await client.PostAsync(Restore, body, Token);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, rejected.StatusCode);
        var head = await SyncJsonAsync(client.GetAsync(Sync, Token));
        Assert.Equal(0, head.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task FullSetQuotasCountUnescapedUtf8AndPermitExactlyOneHundredMiBAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var set = TeachingData(id);
        var docs = set.Documents;
        var ids = Enumerable.Range(1, 20).Select(i => i.ToString()).ToArray();
        docs[0] = new("index", JsonSerializer.Serialize(new
        {
            classes = Array.Empty<string>(),
            machines = new[] { "x" },
            activeId = "x",
            sources = new { },
            lockerSessions = ids,
            activities = new { losik = new { active = "initial", saved = new[] { "saved" } } },
        }));
        var cabinet = new Row("cabinet:x", """{"id":"x","name":"A","color":0,"tasks":[],"round":null}""");
        var saved = new Row("losik:saved", docs[2].Contents.Replace("initial", "saved"));
        Row[] small = [.. docs, cabinet, saved];
        const string locker = """{"roundId":"r","rosterKey":"ę","students":[],"mode":"single","drawn":[],"queue":[],"served":[],"current":""}""";
        var full = locker.PadRight(FiveMiB - 1);
        Assert.Equal(FiveMiB, Encoding.UTF8.GetByteCount(full));
        var large = ids.Select(key => new Row($"locker:{key}", full)).ToArray();
        large[^1] = large[^1] with { Contents = full[..^small.Sum(d => Encoding.UTF8.GetByteCount(d.Contents))] };
        var exact = set with { Documents = [.. small, .. large] };
        var tooMuch = set with { Documents = [.. small, .. large[..^1], large[^1] with { Contents = large[^1].Contents + " " }] };
        using var over = await client.PostAsJsonAsync(Upload, tooMuch, Token);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, over.StatusCode);
        var tooLarge = set with { Documents = [new("locker:x", full + " ")] };
        using var rejected = await client.PostAsJsonAsync(Upload, tooLarge, Token);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, rejected.StatusCode);
        await SyncJsonAsync(client.PostAsJsonAsync(Upload, TeachingData(id, classes: 1), Token));
        var accepted = await SyncJsonAsync(client.PostAsJsonAsync(Restore, exact with { BaseCursor = 1 }, Token));
        Assert.Equal(2, accepted.GetProperty("cursor").GetInt64());
        Assert.Equal(1, accepted.GetProperty("generation").GetInt64());
        using var response = await client.GetAsync(Documents(id, 1), HttpCompletionOption.ResponseHeadersRead, Token);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await using var stream = await response.Content.ReadAsStreamAsync(Token);
        await stream.CopyToAsync(Stream.Null, Token);
    }
}
