using System.Net;
using System.Net.Http.Json;
using System.Text;
using Klasownia.Api.Tests.Support;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.ClassRequests;
using static Klasownia.Api.Tests.Support.SaveData;
using static Klasownia.Api.Tests.Support.SyncRequests;

namespace Klasownia.Api.Tests.Sync;

public sealed class SyncProtocolTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Fact]
    public async Task SyncRequiresAuthenticationAndWritesRequireCsrfAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var anonymous = _app.Client();
        using var head = await anonymous.GetAsync(SyncPath, Token);
        using var read = await anonymous.GetAsync(TeachingPath, Token);
        using var write = await anonymous.PostAsJsonAsync(Upload, TeachingData(id), Token);
        Assert.Equal(HttpStatusCode.Unauthorized, head.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, read.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, write.StatusCode);
        using var signedIn = _app.Client(await _app.IssueAsync(id));
        using var missing = await signedIn.PostAsJsonAsync(Upload, TeachingData(id), Token);
        Assert.Equal(HttpStatusCode.Forbidden, missing.StatusCode);
        var identity = await SyncJsonAsync(signedIn.GetAsync(SyncPath, Token));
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
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = await DeviceIdAsync(client);
        var options = _app.Factory.Services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>()
            .Get(CookieAuthenticationDefaults.AuthenticationScheme);
        var original = options.Events.OnValidatePrincipal;
        options.Events.OnValidatePrincipal = async context =>
        {
            await original(context);
            Assert.NotNull(context.Principal);
            await using var scope = _app.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            Assert.Equal(1, await db.DeviceSessions.ExecuteDeleteAsync(Token));
        };
        using var response = await (operation switch
        {
            "head" => client.GetAsync(SyncPath, Token),
            "read" => client.GetAsync(TeachingQuery(id, device), Token),
            "upload" => client.PostAsJsonAsync(Transfer(Upload, device), TeachingData(id), Token),
            "restore" => client.PostAsJsonAsync(Transfer(Restore, device), TeachingData(id), Token),
            _ => PostClassAsync(client, ClassBody(id, device, Guid.NewGuid())),
        });
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task RetiredRoutesAreNotMappedAsync()
    {
        using var client = await _app.SyncClientAsync(await _app.CreateWorkspaceAsync());
        using var read = await client.GetAsync(SyncPath + "/documents", Token);
        Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
        using var classes = await client.GetAsync(SyncPath + "/classes", Token);
        Assert.Equal(HttpStatusCode.NotFound, classes.StatusCode);
        foreach (var route in new[] { "/mutations", "/initial-upload", "/restore", "/teaching/legacy-receipt",
            "/teaching/legacy-upload-receipt", "/teaching/legacy-restore-receipt" })
        {
            using var response = await client.PostAsJsonAsync(SyncPath + route, new { }, Token);
            Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        }
    }

    [Fact]
    public async Task UnsupportedJsonEncodingIsRejectedBeforeDeserializationAsync()
    {
        using var client = await _app.SyncClientAsync(await _app.CreateWorkspaceAsync());
        using var body = new StringContent("{}", Encoding.Unicode, "application/json");
        using var response = await client.PostAsync(ClassCreate, body, Token);
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, response.StatusCode);
    }

    [Fact]
    public async Task RetainedReceiptWinsOverHistoryFloorButUnknownStaleWorkCannotReplayAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = await InitializeTeachingAsync(client, id);
        var expired = ClassBody(id, device, Guid.NewGuid());
        var retained = ClassBody(id, device, Guid.NewGuid(), 1);
        await SyncJsonAsync(PostClassAsync(client, expired));
        var accepted = await SyncJsonAsync(PostClassAsync(client, retained));
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.MutationReceipts.Where(r => r.Cursor == 2).ExecuteDeleteAsync(Token);
        await db.Workspaces.ExecuteUpdateAsync(s => s.SetProperty(w => w.MinimumCursor, 2L), Token);
        var duplicate = await SyncJsonAsync(PostClassAsync(client, retained));
        Assert.Equal(accepted.GetRawText(), duplicate.GetRawText());
        var stale = await SyncJsonAsync(PostClassAsync(client, expired), HttpStatusCode.Gone);
        Assert.Equal("historyExpired", stale.GetProperty("code").GetString());
        Assert.Equal(2, stale.GetProperty("minimumCursor").GetInt64());
        await SyncJsonAsync(client.GetAsync(TeachingQuery(id, device) + "&after=0", Token), HttpStatusCode.Gone);
        await SyncJsonAsync(client.GetAsync(TeachingQuery(id, device) + "&after=2", Token));
        await SyncJsonAsync(client.GetAsync(TeachingQuery(id, device) + "&after=4", Token), HttpStatusCode.BadRequest);
        var full = await SyncJsonAsync(client.GetAsync(TeachingQuery(id, device), Token));
        Assert.Equal(3, full.GetProperty("cursor").GetInt64());
    }
}
