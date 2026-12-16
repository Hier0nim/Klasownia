using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Klasownia.Api.Tests.Support;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.ClassRequests;
using static Klasownia.Api.Tests.Support.SaveData;
using static Klasownia.Api.Tests.Support.SyncRequests;

namespace Klasownia.Api.Tests.Classes;

public sealed class ClassPayloadTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Fact]
    public async Task IndependentPupilEditsCanOutgrowTransferEntryWithoutLosingDataOnRestoreAsync()
    {
        var workspaceId = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(workspaceId);
        var deviceId = await InitializeTeachingAsync(client, workspaceId);
        var body = ClassBody(workspaceId, deviceId, Guid.NewGuid());
        await SyncJsonAsync(PostClassAsync(client, body));
        var created = JsonElement.Parse(body);
        var pupils = created.GetProperty("pupils");
        var rename = new
        {
            workspaceId,
            deviceId,
            mutationId = Guid.NewGuid(),
            generation = 0,
            baseCursor = 2,
            classId = created.GetProperty("classId"),
            pupilId = pupils[0].GetProperty("pupilId"),
            expectedRevision = 2,
            name = new string('a', FiveMiB + 1),
        };
        await using var host = _app.CreateFactory();
        using var peer = await _app.SyncClientAsync(workspaceId, host);
        var other = rename with
        {
            deviceId = await DeviceIdAsync(peer),
            mutationId = Guid.NewGuid(),
            pupilId = pupils[1].GetProperty("pupilId"),
            name = "Peer",
        };
        var writes = await Task.WhenAll(SyncJsonAsync(client.PostAsJsonAsync(ClassRename, rename, Token)),
            SyncJsonAsync(peer.PostAsJsonAsync(ClassRename, other, Token)));
        Assert.Equal([3L, 4L], writes.Select(r => r.GetProperty("cursor").GetInt64()).Order());
        var restore = TeachingData(workspaceId, 4, classes: 1);
        restore.Documents[^1] = new("class:legacy:1", JsonSerializer.Serialize(new
        {
            id = "legacy:1",
            name = "Class",
            students = new[] { new { id = "p", rename.name } },
        }));
        await AssertSizeErrorAsync(client.PostAsJsonAsync(Transfer(Restore, deviceId), restore, Token), "entryTooLarge", FiveMiB);
        var data = await SyncJsonAsync(client.GetAsync(TeachingQuery(workspaceId, deviceId), Token));
        Assert.Equal(4, data.GetProperty("cursor").GetInt64());
        Assert.Equal(rename.name, data.GetProperty("pupils")[0].GetProperty("value").GetProperty("name").GetString());
        Assert.Equal(other.name, data.GetProperty("pupils")[1].GetProperty("value").GetProperty("name").GetString());
    }

    [Fact]
    public async Task ClassBoundsNumericPaddingWithoutRoundingAcceptedMetadataAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(workspace);
        var device = await InitializeTeachingAsync(client, workspace);
        var body = ClassBody(workspace, device, Guid.NewGuid());
        var number = "0." + new string('1', 62);
        using var tooLong = await PostClassAsync(client, body.Replace("[1,null]", $"[{number}1,null]"));
        Assert.Equal(HttpStatusCode.BadRequest, tooLong.StatusCode);
        await SyncJsonAsync(PostClassAsync(client, body.Replace("[1,null]", $"[{number},null]")));
        var data = await SyncJsonAsync(client.GetAsync(TeachingQuery(workspace, device), Token));
        var tags = data.GetProperty("pupils")[0].GetProperty("value").GetProperty("extensions").GetProperty("tags");
        Assert.Equal(number, tags[0].GetRawText());
        Assert.Equal(JsonValueKind.Null, tags[1].ValueKind);
    }

    private sealed class ChunkedClassBody(byte[] bytes) : ByteArrayContent(bytes)
    {
        protected override bool TryComputeLength(out long length)
        {
            length = 0;
            return false;
        }
    }

    [Fact]
    public async Task ClassBoundsChunkedBodiesAndReplaysAcrossTransferEncodingsAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(workspace);
        var body = ClassBody(workspace, await InitializeTeachingAsync(client, workspace), Guid.NewGuid());
        const int limit = 6 * FiveMiB + 4096;
        var over = new byte[limit + 1];
        over.AsSpan(Encoding.UTF8.GetBytes(body, over)).Fill((byte)' ');
        await AssertSizeErrorAsync(SendAsync(over), "requestTooLarge", limit);
        var ack = await SyncJsonAsync(SendAsync(Encoding.UTF8.GetBytes(body)));
        Assert.True(JsonElement.DeepEquals(ack, await SyncJsonAsync(PostClassAsync(client, body))));
        var changed = await SyncJsonAsync(SendAsync(Encoding.UTF8.GetBytes(body + " ")), HttpStatusCode.Conflict);
        Assert.Equal("mutationIdReused", changed.GetProperty("code").GetString());

        async Task<HttpResponseMessage> SendAsync(byte[] bytes)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, ClassCreate) { Content = new ChunkedClassBody(bytes) };
            request.Content.Headers.ContentType = new("application/json");
            request.Headers.TransferEncodingChunked = true;
            return await client.SendAsync(request, Token);
        }
    }
}
