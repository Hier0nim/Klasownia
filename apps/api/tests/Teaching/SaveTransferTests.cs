using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Klasownia.Api.Tests.Support;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.SaveData;
using static Klasownia.Api.Tests.Support.SyncRequests;

namespace Klasownia.Api.Tests.Teaching;

public sealed class SaveTransferTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Fact]
    public async Task MixedUploadPreservesOrderReferencesAndExtensionsAfterRestartAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var input = MixedSave(id);
        await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(client)), input, Token));
        await _app.RestartAsync();
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var data = await ReadSnapshotAsync(db);
        Assert.Equal(1, data.Timers.Single().Revision);
        Assert.All(data.Matches, match => Assert.Equal(1, match.Revision));
        Assert.Equal(6, data.Matches.Count);
        Assert.Equal(2, data.Tasks.Count);
        Assert.Equal(12, data.Participants.Count);
        var exported = data.Export().ToDictionary(r => r.Key, r => r.Value);
        Assert.All(input.Documents, item => Assert.True(JsonElement.DeepEquals(JsonElement.Parse(item.Contents), exported[item.Key])));
    }

    [Fact]
    public async Task TeachingMixedRestoreIsAtomicAndReplaysAcrossGenerationChangeAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = Assert.Single(await ListAsync(client)).Id;
        var request = MixedSave(id);
        var url = $"{TeachingPath}/restore?deviceId={device}";
        var initial = await SyncJsonAsync(client.PostAsJsonAsync($"{TeachingPath}/initial-upload?deviceId={device}", request, Token));
        Assert.Equal(1, initial.GetProperty("cursor").GetInt64());
        var restore = request with { BaseCursor = 1, MutationId = Guid.NewGuid() };
        var bad = restore with { Documents = request.Documents.Select(d => d with { Contents = d.Contents.Replace("\"roundId\":\"first\"", "\"roundId\":\"stale\"") }).ToArray() };
        using var failed = await client.PostAsJsonAsync(url, bad, Token);
        Assert.Equal(HttpStatusCode.BadRequest, failed.StatusCode);
        var query = $"{TeachingPath}?workspaceId={id}&deviceId={device}&generation=";
        var full = await SyncJsonAsync(client.GetAsync(query + "0", Token));
        Assert.Equal(6, full.GetProperty("matches").GetArrayLength());
        var ack = await SyncJsonAsync(client.PostAsJsonAsync(url, restore, Token));
        Assert.Equal(1, ack.GetProperty("generation").GetInt64());
        Assert.Equal(2, ack.GetProperty("cursor").GetInt64());
        Assert.True(JsonElement.DeepEquals(ack, await SyncJsonAsync(client.PostAsJsonAsync(url, restore, Token))));
        var delta = await SyncJsonAsync(client.GetAsync(query + "1&after=2", Token));
        Assert.Empty(delta.GetProperty("tasks").EnumerateArray());
        await SyncJsonAsync(client.GetAsync(query + "0", Token), HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task TaskUrlMustFitQrByteCapacityAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = await DeviceIdAsync(client);
        var input = MixedSave(id);
        var url = "https://example.org/" + new string('界', 770) + "a";
        Assert.Equal(2331, System.Text.Encoding.UTF8.GetByteCount(url));
        var route = Transfer(Upload, device);
        Snapshot WithUrl(string value) => input with
        {
            Documents = input.Documents.Select(d => d with { Contents = d.Contents.Replace("https://example.org/?q=%2f", value) }).ToArray(),
        };
        using var denied = await client.PostAsJsonAsync(route, WithUrl(url + "a"), Token);
        Assert.Equal(HttpStatusCode.BadRequest, denied.StatusCode);
        await SyncJsonAsync(client.PostAsJsonAsync(route, WithUrl(url), Token));
    }
}
