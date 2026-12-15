using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing.Handlers;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Xunit;

namespace Klasownia.Api.Tests;

public sealed partial class DeviceSessionTests
{
    private const string Sync = "/api/sync";
    private const string Mutations = Sync + "/mutations";
    private const int FiveMiB = 5 * 1024 * 1024;

    private static string Documents(Guid id, long generation = 0) =>
        $"{Sync}/documents?workspaceId={id}&generation={generation}";

    private async Task<HttpClient> SyncClientAsync(Guid id)
    {
        var client = Client(await IssueAsync(id));
        client.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(client));
        return client;
    }

    private sealed record Edit(string Key, long ExpectedRevision, int Version, string Contents);
    private sealed record Save(Guid WorkspaceId, Guid MutationId, long Generation, long BaseCursor, Edit[] Changes);

    private static Save Replace(Guid workspaceId, string key = "timer", string contents = "{}", long revision = 0) =>
        new(workspaceId, Guid.NewGuid(), 0, revision, [new(key, revision, 1, contents)]);

    private static async Task<JsonElement> SyncJsonAsync(Task<HttpResponseMessage> request,
        HttpStatusCode expected = HttpStatusCode.OK)
    {
        using var response = await request;
        Assert.Equal(expected, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        return await response.Content.ReadFromJsonAsync<JsonElement>(Token);
    }

    [Fact]
    public async Task SyncRequiresAuthenticationAndWritesRequireCsrfAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var anonymous = Client();
        using var head = await anonymous.GetAsync(Sync, Token);
        using var read = await anonymous.GetAsync(Documents(id), Token);
        using var write = await anonymous.PostAsJsonAsync(Mutations, Replace(id), Token);
        Assert.Equal(HttpStatusCode.Unauthorized, head.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, read.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, write.StatusCode);
        using var signedIn = Client(await IssueAsync(id));
        using var missing = await signedIn.PostAsJsonAsync(Mutations, Replace(id), Token);
        Assert.Equal(HttpStatusCode.Forbidden, missing.StatusCode);
        var identity = await SyncJsonAsync(signedIn.GetAsync(Sync, Token));
        Assert.Equal(id, identity.GetProperty("workspaceId").GetGuid());
        Assert.Equal(0, identity.GetProperty("generation").GetInt64());
        Assert.Equal(0, identity.GetProperty("cursor").GetInt64());
        Assert.Equal(0, identity.GetProperty("minimumCursor").GetInt64());
    }

    [Theory]
    [InlineData("head")]
    [InlineData("read")]
    [InlineData("write")]
    [InlineData("upload")]
    [InlineData("restore")]
    public async Task RevocationAfterCookieValidationStopsSyncAsync(string operation)
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var options = _factory.Services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>()
            .Get(CookieAuthenticationDefaults.AuthenticationScheme);
        var original = options.Events.OnValidatePrincipal;
        options.Events.OnValidatePrincipal = async context =>
        {
            await original(context);
            Assert.NotNull(context.Principal);
            await using var scope = _factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            Assert.Equal(1, await db.DeviceSessions.ExecuteDeleteAsync(Token));
        };
        using var response = await (operation switch
        {
            "head" => client.GetAsync(Sync, Token),
            "read" => client.GetAsync(Documents(id), Token),
            "upload" => client.PostAsJsonAsync(Upload, TeachingData(id), Token),
            "restore" => client.PostAsJsonAsync(Restore, TeachingData(id), Token),
            _ => client.PostAsJsonAsync(Mutations, Replace(id), Token),
        });
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task AnotherLoginOrGenerationCannotReadWriteOrReplayTheOriginalReceiptAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        using var other = await SyncClientAsync(await CreateWorkspaceAsync());
        var save = Replace(id);
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, save, Token));
        var denied = await SyncJsonAsync(other.PostAsJsonAsync(Mutations, save, Token), HttpStatusCode.Conflict);
        Assert.Equal("workspaceChanged", denied.GetProperty("code").GetString());
        await SyncJsonAsync(other.GetAsync(Documents(id), Token), HttpStatusCode.Conflict);
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.Workspaces.Where(w => w.Id == id).ExecuteUpdateAsync(s => s.SetProperty(w => w.Generation, 1L), Token);
        var old = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, save, Token), HttpStatusCode.Conflict);
        Assert.Equal("generationChanged", old.GetProperty("code").GetString());
        Assert.Equal(1, old.GetProperty("generation").GetInt64());
        await SyncJsonAsync(client.GetAsync(Documents(id), Token), HttpStatusCode.Conflict);
        Assert.Single(await db.MutationReceipts.ToListAsync(Token));
    }

    [Fact]
    public async Task ConcurrentEditsToOneClassCommitOnceAndReturnTheWinningRevisionAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var first = await SyncClientAsync(id);
        using var second = await SyncClientAsync(id);
        const string key = "class:legacy";
        await SyncJsonAsync(first.PostAsJsonAsync(Mutations, Replace(id, key, "{\"id\":\"legacy\"}"), Token));
        var edits = new[]
        {
            Replace(id, key, "{\"id\":\"legacy\",\"name\":\"A\"}", 1),
            Replace(id, key, "{\"id\":\"legacy\",\"name\":\"B\"}", 1),
        };
        var responses = await Task.WhenAll(first.PostAsJsonAsync(Mutations, edits[0], Token),
            second.PostAsJsonAsync(Mutations, edits[1], Token));
        using var accepted = Assert.Single(responses, r => r.IsSuccessStatusCode);
        using var rejected = Assert.Single(responses, r => r.StatusCode == HttpStatusCode.Conflict);
        var error = await rejected.Content.ReadFromJsonAsync<JsonElement>(Token);
        Assert.Equal("revisionConflict", error.GetProperty("code").GetString());
        var conflict = Assert.Single(error.GetProperty("conflicts").EnumerateArray());
        Assert.Equal(key, conflict.GetProperty("key").GetString());
        Assert.Equal(2, conflict.GetProperty("revision").GetInt64());
        Assert.False(conflict.GetProperty("deleted").GetBoolean());
        var read = await SyncJsonAsync(second.GetAsync(Documents(id) + "&after=0", Token));
        var row = Assert.Single(read.GetProperty("documents").EnumerateArray());
        Assert.Equal(2, read.GetProperty("cursor").GetInt64());
        Assert.Equal(edits[Array.IndexOf(responses, accepted)].Changes[0].Contents, row.GetProperty("contents").GetString());
    }

    [Fact]
    public async Task IndependentOfflineEditsPreserveExactKeysAndOnlyChangedRowsFollowTheCursorAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var first = await SyncClientAsync(id);
        using var second = await SyncClientAsync(id);
        var left = Replace(id, "class:A:7 ", "{\"id\":\"A:7 \"}");
        var right = Replace(id, "class:a:7 ", "{\"id\":\"a:7 \"}");
        var saves = await Task.WhenAll(SyncJsonAsync(first.PostAsJsonAsync(Mutations, left, Token)),
            SyncJsonAsync(second.PostAsJsonAsync(Mutations, right, Token)));
        Assert.Equal([1L, 2L], saves.Select(s => s.GetProperty("cursor").GetInt64()).Order());
        var full = await SyncJsonAsync(first.GetAsync(Documents(id), Token));
        Assert.Equal(id, full.GetProperty("workspaceId").GetGuid());
        Assert.Equal(0, full.GetProperty("generation").GetInt64());
        Assert.Equal(2, full.GetProperty("cursor").GetInt64());
        Assert.Equal(["class:A:7 ", "class:a:7 "], full.GetProperty("documents").EnumerateArray()
            .Select(d => d.GetProperty("key").GetString()).Order(StringComparer.Ordinal));
        var delta = await SyncJsonAsync(first.GetAsync(Documents(id) + "&after=1", Token));
        var row = Assert.Single(delta.GetProperty("documents").EnumerateArray());
        Assert.Equal(1, row.GetProperty("version").GetInt32());
        Assert.Equal(2, row.GetProperty("revision").GetInt64());
        var latest = saves[0].GetProperty("cursor").GetInt64() == 2 ? left : right;
        Assert.Equal(latest.Changes[0].Contents, row.GetProperty("contents").GetString());
        var empty = await SyncJsonAsync(second.GetAsync(Documents(id) + "&after=2", Token));
        Assert.Empty(empty.GetProperty("documents").EnumerateArray());
    }

    [Theory]
    [InlineData("")]
    [InlineData("&after=0")]
    public async Task ReadKeepsTheSameSnapshotWhenAnotherDeviceCommitsAfterTheHeadQueryAsync(string query)
    {
        var id = await CreateWorkspaceAsync();
        using var writer = await SyncClientAsync(id);
        await SyncJsonAsync(writer.PostAsJsonAsync(Mutations, Replace(id), Token));
        var cookie = await IssueAsync(id);
        var interceptor = new BeforeDocumentsQuery();
        await using var readerFactory = _factory.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.ConfigureDbContext<KlasowniaDbContext>(options => options.AddInterceptors(interceptor))));
        var jar = new CookieContainer();
        jar.SetCookies(Api, cookie!.ToString());
        using var reader = readerFactory.CreateDefaultClient(Api, new CookieContainerHandler(jar));
        var update = Replace(id, "timer", "{\"round\":2}", 1);
        interceptor.Commit = () => SyncJsonAsync(writer.PostAsJsonAsync(Mutations, update, Token));
        var snapshot = await SyncJsonAsync(reader.GetAsync(Documents(id) + query, Token));
        Assert.Null(interceptor.Commit);
        Assert.Equal(1, snapshot.GetProperty("cursor").GetInt64());
        var original = Assert.Single(snapshot.GetProperty("documents").EnumerateArray());
        Assert.Equal(1, original.GetProperty("revision").GetInt64());
        Assert.Equal("{}", original.GetProperty("contents").GetString());
        var next = await SyncJsonAsync(reader.GetAsync(Documents(id) + "&after=1", Token));
        Assert.Equal(2, next.GetProperty("cursor").GetInt64());
        Assert.Equal(update.Changes[0].Contents, next.GetProperty("documents")[0].GetProperty("contents").GetString());
    }

    private sealed class BeforeDocumentsQuery : DbCommandInterceptor
    {
        public Func<Task>? Commit { get; set; }

        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (Commit is { } write && command.CommandText.Contains("FROM \"Documents\""))
            {
                Commit = null;
                await write();
            }
            return result;
        }
    }

    [Fact]
    public async Task MatchingRetryAfterRestartAndFurtherChangesReturnsTheOriginalResultAsync()
    {
        var id = await CreateWorkspaceAsync();
        var cookie = await IssueAsync(id);
        using var first = Client(cookie);
        first.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(first));
        const string secret = "Synthetic private title 076da";
        var save = Replace(id, "gramy:initial", JsonSerializer.Serialize(new { id = "initial", name = secret }));
        var accepted = await SyncJsonAsync(first.PostAsJsonAsync(Mutations, save, Token));
        Assert.Equal(save.MutationId, accepted.GetProperty("mutationId").GetGuid());
        Assert.Equal(1, accepted.GetProperty("cursor").GetInt64());
        var revision = Assert.Single(accepted.GetProperty("revisions").EnumerateArray());
        Assert.Equal("gramy:initial", revision.GetProperty("key").GetString());
        Assert.Equal(1, revision.GetProperty("revision").GetInt64());
        await _factory.DisposeAsync();
        Assert.DoesNotContain(secret, Encoding.UTF8.GetString(await File.ReadAllBytesAsync(
            Path.Combine(_directory.FullName, "test.db"), Token)));
        _factory = CreateFactory();
        using var retry = Client(cookie);
        retry.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(retry));
        // Chain the acknowledged document revision without skipping unread workspace changes.
        var next = Replace(id, "gramy:initial", "{\"id\":\"initial\"}", 1) with { BaseCursor = 0 };
        await SyncJsonAsync(retry.PostAsJsonAsync(Mutations, next, Token));
        var replay = await SyncJsonAsync(retry.PostAsJsonAsync(Mutations, save, Token));
        Assert.Equal(accepted.GetRawText(), replay.GetRawText());
        var reused = await SyncJsonAsync(retry.PostAsJsonAsync(Mutations,
            save with { Changes = [save.Changes[0] with { Contents = next.Changes[0].Contents }] }, Token), HttpStatusCode.Conflict);
        Assert.Equal("mutationIdReused", reused.GetProperty("code").GetString());
        var result = await SyncJsonAsync(retry.GetAsync(Documents(id), Token));
        Assert.Equal(2, result.GetProperty("cursor").GetInt64());
        Assert.Equal(next.Changes[0].Contents, result.GetProperty("documents")[0].GetProperty("contents").GetString());
        AssertNotLogged(secret);
    }

    [Fact]
    public async Task RetainedReceiptWinsOverHistoryFloorButUnknownStaleWorkCannotReplayAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var expired = Replace(id);
        var retained = Replace(id, "index");
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, expired, Token));
        var accepted = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, retained, Token));
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.MutationReceipts.Where(r => r.Cursor == 1).ExecuteDeleteAsync(Token);
        await db.Workspaces.ExecuteUpdateAsync(s => s.SetProperty(w => w.MinimumCursor, 1L), Token);
        var duplicate = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, retained, Token));
        Assert.Equal(accepted.GetRawText(), duplicate.GetRawText());
        var stale = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, expired, Token), HttpStatusCode.Gone);
        Assert.Equal("historyExpired", stale.GetProperty("code").GetString());
        Assert.Equal(1, stale.GetProperty("minimumCursor").GetInt64());
        await SyncJsonAsync(client.GetAsync(Documents(id) + "&after=0", Token), HttpStatusCode.Gone);
        await SyncJsonAsync(client.GetAsync(Documents(id) + "&after=1", Token));
        var future = Replace(id) with { BaseCursor = 3 };
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, future, Token), HttpStatusCode.BadRequest);
        await SyncJsonAsync(client.GetAsync(Documents(id) + "&after=3", Token), HttpStatusCode.BadRequest);
        var full = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        Assert.Equal(2, full.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task FailedReceiptInsertRollsBackDocumentKeyAndHeadAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.Database.ExecuteSqlRawAsync("""
            CREATE TRIGGER rejectReceipt BEFORE INSERT ON MutationReceipts
            BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END;
            """, Token);
        var save = Replace(id);
        using var failed = await client.PostAsJsonAsync(Mutations, save, Token);
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        Assert.False(await db.MutationReceipts.AnyAsync(Token));
        Assert.False(await db.Documents.AnyAsync(Token));
        var workspace = await db.Workspaces.SingleAsync(Token);
        Assert.Equal(0, workspace.Cursor);
        Assert.Null(workspace.WrappedKey);
        await db.Database.ExecuteSqlRawAsync("DROP TRIGGER rejectReceipt;", Token);
        var accepted = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, save, Token));
        Assert.Equal(1, accepted.GetProperty("cursor").GetInt64());
    }

    [Theory]
    [InlineData("unknown:123", "{}", 1, 0)]
    [InlineData("class:", "{}", 1, 0)]
    [InlineData("timer", "not-json", 1, 0)]
    [InlineData("timer", "{\"nested\":{\"__proto__\":{}}}", 1, 0)]
    [InlineData("timer", """{"nested":{"__proto_\ud800":0}}""", 1, 0)]
    [InlineData("timer", """{"unrelated\udc00":0}""", 1, 0)]
    [InlineData("timer", "null", 1, 0)]
    [InlineData("timer", "{}", 2, 0)]
    [InlineData("timer", "{}", 1, -1)]
    [InlineData("timer", "{}", 1, 9_007_199_254_740_992)]
    public async Task InvalidChangeCannotAdvanceTheHeadAsync(string key, string contents, int version, long revision)
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var save = Replace(id) with { Changes = [new(key, revision, version, contents)] };
        using var response = await client.PostAsJsonAsync(Mutations, save, Token);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var head = await SyncJsonAsync(client.GetAsync(Sync, Token));
        Assert.Equal(0, head.GetProperty("cursor").GetInt64());
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.False(await db.MutationReceipts.AnyAsync(Token));
    }

    [Fact]
    public async Task InterruptedReadCanRestartWithUnicodeAcrossOutputSegmentsAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var text = "{\"x\":\"".PadRight(16 * 1024 - 1, 'a') + "🌍" + new string('ę', 128 * 1024) + "\"}";
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, Replace(id, contents: text), Token));
        using (var response = await client.GetAsync(Documents(id), HttpCompletionOption.ResponseHeadersRead, Token))
        {
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var stream = await response.Content.ReadAsStreamAsync(Token);
            await stream.ReadExactlyAsync(new byte[1024], Token);
        }
        var read = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        Assert.Equal(1, read.GetProperty("cursor").GetInt64());
        Assert.Equal(text, read.GetProperty("documents")[0].GetProperty("contents").GetString());
    }

    [Fact]
    public async Task ValidUnicodePropertyNamesRoundTripAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        const string contents = """{"żółć":{"__proto_\ud83d\ude00":0}}""";
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, Replace(id, contents: contents), Token));
        var read = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        Assert.Equal(contents, read.GetProperty("documents")[0].GetProperty("contents").GetString());
    }

    [Fact]
    public async Task UnsupportedJsonEncodingIsRejectedBeforeDeserializationAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        using var body = new StringContent("{}", Encoding.UTF8, "application/json");
        body.Headers.ContentType!.CharSet = "unknown";
        using var response = await client.PostAsync(Mutations, body, Token);
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, response.StatusCode);
    }

    [Fact]
    public async Task MutationRequiresExplicitBaselineGenerationAndDistinctChangesAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var save = Replace(id);
        foreach (var invalid in new object[]
        {
            new { save.WorkspaceId, save.MutationId, save.Changes, save.Generation },
            new { save.WorkspaceId, save.MutationId, save.Changes, save.BaseCursor },
            save with { Changes = [] },
            save with { Changes = [save.Changes[0], save.Changes[0]] },
            save with { Changes = [save.Changes[0], new("index", 0, 1, "not-json")] },
            Batch(id, 0, save.Changes[0], new Removal("timer", 1)),
            Batch(id, 0, new Removal("timer", 0)),
            Batch(id, 0, new { Key = "timer", ExpectedRevision = 1, Version = 1, Contents = "{}", Deleted = true }),
            save with { Changes = [null!] },
        })
        {
            using var response = await client.PostAsJsonAsync(Mutations, invalid, Token);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }
    }

    [Fact]
    public async Task Utf8QuotasCountLiveBytesAfterReplacementAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var text = "{\"x\":\"" + new string('a', FiveMiB - 10) + "ą\"}";
        Assert.Equal(FiveMiB, Encoding.UTF8.GetByteCount(text));
        using var oversized = await client.PostAsJsonAsync(Mutations, Replace(id, contents: text + " "), Token);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, oversized.StatusCode);
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, Replace(id, contents: text), Token));
        await using (var scope = _factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            var workspace = await db.Workspaces.SingleAsync(Token);
            using var documents = db.DocumentsFor(workspace);
            workspace.Cursor++;
            var bytes = Encoding.UTF8.GetBytes(text);
            for (var i = 0; i < 19; i++)
            {
                db.Documents.Add(documents.CreateReplacement($"locker:{i}", bytes));
            }
            await db.SaveChangesAsync(Token);
        }
        using var overQuota = await client.PostAsJsonAsync(Mutations, Replace(id, "index"), Token);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, overQuota.StatusCode);
        var replacement = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, Replace(id, "timer", text, 1), Token));
        Assert.Equal(3, replacement.GetProperty("cursor").GetInt64());
        var exchange = Batch(id, 3, new Edit("index", 0, 1, text), new Removal("locker:0", 2));
        var result = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, exchange, Token));
        Assert.Equal(4, result.GetProperty("cursor").GetInt64());
        using var tooMuch = await client.PostAsJsonAsync(Mutations, Replace(id, "class:another"), Token);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, tooMuch.StatusCode);
    }
}
