using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Klasownia.Api.Teaching.Transfer;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.SaveData;

namespace Klasownia.Api.Tests.Support;

internal static class SyncRequests
{
    internal const string SyncPath = "/api/sync";
    internal const int FiveMiB = 5 * 1024 * 1024;
    internal const string TeachingPath = SyncPath + "/teaching";
    internal const string Upload = TeachingPath + "/initial-upload";
    internal const string Restore = TeachingPath + "/restore";

    internal static async Task<Guid> DeviceIdAsync(HttpClient client) =>
        Assert.Single(await ListAsync(client), d => d.IsCurrent).Id;

    internal static string TeachingQuery(Guid id, Guid deviceId, long generation = 0) =>
        $"{TeachingPath}?workspaceId={id}&deviceId={deviceId}&generation={generation}";

    internal static string Transfer(string path, Guid deviceId) => $"{path}?deviceId={deviceId}";

    internal static async Task<JsonElement> SyncJsonAsync(Task<HttpResponseMessage> request,
        HttpStatusCode expected = HttpStatusCode.OK)
    {
        using var response = await request;
        Assert.Equal(expected, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        return await response.Content.ReadFromJsonAsync<JsonElement>(Token);
    }

    internal static async Task AssertSizeErrorAsync(Task<HttpResponseMessage> request, string code, int limit)
    {
        var error = await SyncJsonAsync(request, HttpStatusCode.RequestEntityTooLarge);
        Assert.Equal(code, error.GetProperty("code").GetString());
        Assert.Equal(limit, error.GetProperty("limitBytes").GetInt32());
    }

    internal static async Task<Guid> InitializeTeachingAsync(HttpClient client, Guid workspace)
    {
        var device = await DeviceIdAsync(client);
        await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Upload, device), TeachingData(workspace), Token));
        return device;
    }

    internal sealed record TeachingRequest(Guid WorkspaceId, Guid DeviceId, Guid MutationId, long Generation,
        long BaseCursor, long ExpectedRevision, object Change);

    internal static Task<HttpResponseMessage> SendTeachingAsync(HttpClient client, string path, TeachingRequest request) =>
        client.PostAsJsonAsync($"{TeachingPath}/{path}", request, Token);

    internal static async Task<TeachingSnapshot> ReadSnapshotAsync(KlasowniaDbContext db)
    {
        var current = await db.Workspaces.AsNoTracking().SingleAsync(Token);
        return await TeachingSnapshot.ReadAsync(db, current, null, verifyOnly: false, Token);
    }
}
