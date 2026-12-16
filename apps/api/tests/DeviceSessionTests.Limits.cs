using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Klasownia.Api.Tests;

public sealed partial class DeviceSessionTests
{
    [Theory]
    [InlineData("WorkspaceBytes", "104857601")]
    [InlineData("WorkspaceBytes", "2147483648")]
    [InlineData("WorkspaceBytes", "5242879")]
    [InlineData("DocumentBytes", "5242881")]
    [InlineData("DocumentBytes", "0")]
    [InlineData("Devices", "21")]
    [InlineData("Devices", "1")]
    [InlineData("Devices", "")]
    [InlineData("Devices", "2.5")]
    public async Task InvalidSyncLimitsStopStartupAsync(string name, string value)
    {
        var key = $"SyncLimits:{name}";
        await using var factory = _factory.WithWebHostBuilder(builder => builder.UseSetting(key, value));
        var error = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains(key, error.Message);
    }

    private WebApplicationFactory<Program> LimitedFactory(int workspace, int document) =>
        _factory.WithWebHostBuilder(builder => builder.UseSetting("SyncLimits:WorkspaceBytes", workspace.ToString())
            .UseSetting("SyncLimits:DocumentBytes", document.ToString()));

    private async Task<HttpClient> LimitedClientAsync(Guid id, WebApplicationFactory<Program> factory)
    {
        var client = Client(await IssueAsync(id), factory: factory);
        client.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(client));
        return client;
    }

    private static async Task AssertSizeErrorAsync(Task<HttpResponseMessage> request, string code, int limit)
    {
        var error = await SyncJsonAsync(request, HttpStatusCode.RequestEntityTooLarge);
        Assert.Equal(code, error.GetProperty("code").GetString());
        Assert.Equal(limit, error.GetProperty("limitBytes").GetInt32());
    }

    [Fact]
    public async Task ConfiguredLimitsCountUtf8AndRejectTheEntireBatchAsync()
    {
        var id = await CreateWorkspaceAsync();
        await using var factory = LimitedFactory(12, 10);
        using var client = await LimitedClientAsync(id, factory);
        const string text = "{\"x\":\"ą\"}";
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, Replace(id, contents: text), Token));
        var exchange = Batch(id, 1, new Removal("timer", 1), new Edit("index", 0, 1, text + " "));
        await AssertSizeErrorAsync(client.PostAsJsonAsync(Mutations, exchange, Token), "documentTooLarge", 10);
        var over = Batch(id, 1, new Edit("index", 0, 1, text), new Edit("timer", 1, 1, "{} "));
        await AssertSizeErrorAsync(client.PostAsJsonAsync(Mutations, over, Token), "workspaceTooLarge", 12);
        var exact = over with { Changes = [new Edit("index", 0, 1, text), new Edit("timer", 1, 1, "{}")] };
        var accepted = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, exact, Token));
        Assert.Equal(2, accepted.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task ConcurrentWritersOnSeparateHostsCannotBothSpendTheLastBytesAsync()
    {
        var id = await CreateWorkspaceAsync();
        await using var a = LimitedFactory(5, 3);
        await using var b = LimitedFactory(5, 3);
        using var first = await LimitedClientAsync(id, a);
        using var second = await LimitedClientAsync(id, b);
        var writes = await Task.WhenAll(first.PostAsJsonAsync(Mutations, Replace(id, "timer", "{} "), Token),
            second.PostAsJsonAsync(Mutations, Replace(id, "index", "{} "), Token));
        using var winner = Assert.Single(writes, r => r.StatusCode == HttpStatusCode.OK);
        using var loser = Assert.Single(writes, r => r.StatusCode == HttpStatusCode.RequestEntityTooLarge);
        var state = await SyncJsonAsync(first.GetAsync(Documents(id), Token));
        Assert.Equal(1, state.GetProperty("cursor").GetInt64());
        Assert.Single(state.GetProperty("documents").EnumerateArray());
    }

    [Theory]
    [InlineData(Upload)]
    [InlineData(Restore)]
    public async Task ConfiguredLimitsRejectFullSetBeforeReplacingDataAsync(string path)
    {
        var id = await CreateWorkspaceAsync();
        var restore = path == Restore;
        var set = TeachingData(id, cursor: restore ? 1 : 0, classes: 1);
        var sizes = set.Documents.Select(d => Encoding.UTF8.GetByteCount(d.Contents)).ToArray();
        await using var factory = LimitedFactory(sizes.Sum(), sizes.Max());
        using var client = await LimitedClientAsync(id, factory);
        if (restore)
        {
            await SyncJsonAsync(client.PostAsJsonAsync(Mutations, Replace(id), Token));
        }
        var oversized = set.Documents.Select((d, i) => sizes[i] == sizes.Max()
            ? d with { Contents = d.Contents + " " } : d).ToArray();
        await AssertSizeErrorAsync(client.PostAsJsonAsync(path, set with { Documents = oversized }, Token),
            "documentTooLarge", sizes.Max());
        var extra = set.Documents[^1] with { Contents = set.Documents[^1].Contents + " " };
        await AssertSizeErrorAsync(client.PostAsJsonAsync(path,
            set with { Documents = [.. set.Documents[..^1], extra] }, Token), "workspaceTooLarge", sizes.Sum());
        var state = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        Assert.Equal(set.BaseCursor, state.GetProperty("cursor").GetInt64());
        Assert.Equal(restore ? 1 : 0, state.GetProperty("documents").GetArrayLength());
        var accepted = await SyncJsonAsync(client.PostAsJsonAsync(path, set, Token));
        Assert.Equal(set.BaseCursor + 1, accepted.GetProperty("cursor").GetInt64());
    }

    [Theory]
    [InlineData(Mutations)]
    [InlineData(Upload)]
    [InlineData(Restore)]
    public async Task TighterLimitsStillReplayCommittedRequestsAndRejectIdReuseAsync(string path)
    {
        var id = await CreateWorkspaceAsync();
        using var original = await SyncClientAsync(id);
        object input = path == Mutations ? Replace(id, contents: "{} ") : TeachingData(id);
        var accepted = await SyncJsonAsync(original.PostAsJsonAsync(path, input, Token));
        await using var factory = LimitedFactory(2, 2);
        using var limited = await LimitedClientAsync(id, factory);
        var replay = await SyncJsonAsync(limited.PostAsJsonAsync(path, input, Token));
        Assert.True(JsonElement.DeepEquals(accepted, replay));
        object changed = input is Save save ? save with { Changes = [new Edit("index", 0, 1, "{} ")] }
            : ((Snapshot)input) with { BaseCursor = 1 };
        var conflict = await SyncJsonAsync(limited.PostAsJsonAsync(path, changed, Token), HttpStatusCode.Conflict);
        Assert.Equal("mutationIdReused", conflict.GetProperty("code").GetString());
        var head = await SyncJsonAsync(limited.GetAsync(Sync, Token));
        Assert.Equal(1, head.GetProperty("cursor").GetInt64());
    }

    [Theory]
    [InlineData(Mutations, "revisionConflict")]
    [InlineData(Upload, "workspaceNotPristine")]
    [InlineData(Restore, "headChanged")]
    public async Task ConflictsTakePrecedenceOverConfiguredLimitsAsync(string path, string code)
    {
        var id = await CreateWorkspaceAsync();
        using var writer = await SyncClientAsync(id);
        object stale = path == Mutations ? Replace(id, contents: "{} ") : TeachingData(id);
        await SyncJsonAsync(writer.PostAsJsonAsync(Mutations, Replace(id), Token));
        await using var factory = LimitedFactory(2, 2);
        using var limited = await LimitedClientAsync(id, factory);
        var conflict = await SyncJsonAsync(limited.PostAsJsonAsync(path, stale, Token), HttpStatusCode.Conflict);
        Assert.Equal(code, conflict.GetProperty("code").GetString());
    }

    private WebApplicationFactory<Program> TwoDeviceFactory() =>
        _factory.WithWebHostBuilder(builder => builder.UseSetting("SyncLimits:Devices", "2"));

    private static async Task AssertDeviceLimitAsync(HttpResponseMessage response, int limit)
    {
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.False(response.Headers.Contains("Set-Cookie"));
        var error = await response.Content.ReadFromJsonAsync<JsonElement>(Token);
        Assert.Equal("deviceLimitExceeded", error.GetProperty("code").GetString());
        Assert.Equal(limit, error.GetProperty("limit").GetInt32());
    }

    [Fact]
    public async Task ConfiguredDeviceLimitSerializesPairingAndAllowsRetryAfterRevocationAsync()
    {
        var id = await CreateWorkspaceAsync();
        await using var factory = TwoDeviceFactory();
        using var teacher = Client(await IssueAsync(id), factory: factory);
        using var first = Client(factory: factory);
        using var second = Client(factory: factory);
        var a = await ReviewAsync(teacher, await StartAsync(first));
        var b = await ReviewAsync(teacher, await StartAsync(second));
        await PostAsync(teacher, "approve", new { a.ReviewToken });
        await PostAsync(teacher, "approve", new { b.ReviewToken });
        var results = await Task.WhenAll(PairAsync(first, "complete", new { a.Id }),
            PairAsync(second, "complete", new { b.Id }));
        using var winner = Assert.Single(results, r => r.StatusCode == HttpStatusCode.NoContent);
        using var loser = Assert.Single(results, r => r.StatusCode == HttpStatusCode.Conflict);
        await AssertDeviceLimitAsync(loser, 2);
        using var third = Client(factory: factory);
        var c = await ReviewAsync(teacher, await StartAsync(third));
        using var denied = await PairAsync(teacher, "approve", new { c.ReviewToken });
        await AssertDeviceLimitAsync(denied, 2);

        var paired = Assert.Single(await ListAsync(teacher), device => !device.IsCurrent);
        teacher.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(teacher));
        using var revoke = await teacher.DeleteAsync($"{Devices}/{paired.Id}", Token);
        Assert.Equal(HttpStatusCode.NoContent, revoke.StatusCode);
        var (browser, review) = loser == results[0] ? (first, a) : (second, b);
        await PostAsync(browser, "complete", new { review.Id });
        Assert.Equal(2, (await ListAsync(teacher)).Length);
    }
}
