using System.Net;
using System.Net.Http.Json;
using Klasownia.Api.Tests.Support;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Net.Http.Headers;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;

namespace Klasownia.Api.Tests.Auth;

public sealed class DeviceSessionTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Fact]
    public async Task HealthDoesNotAuthenticateCookiesWhenTheDatabaseFailsAsync()
    {
        using var client = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        Assert.Single(await ListAsync(client));
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.Database.ExecuteSqlRawAsync("DROP TABLE Workspaces;", Token);
        using var response = await client.GetAsync("/api/health", Token);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Empty(await response.Content.ReadAsStringAsync(Token));
    }

    [Fact]
    public async Task PersistentCookieSurvivesApiRestartAsync()
    {
        var cookie = await _app.IssueAsync(await _app.CreateWorkspaceAsync());
        await _app.RestartAsync();
        using var client = _app.Client(cookie);
        Assert.True(Assert.Single(await ListAsync(client)).IsCurrent);
    }

    [Fact]
    public async Task LogoutInvalidatesEvenACopiedPersistentCookieWithoutLoggingCredentialsAsync()
    {
        var cookie = await _app.IssueAsync(await _app.CreateWorkspaceAsync());
        Assert.NotNull(cookie);
        AssertHostCookie(cookie, "__Host-Klasownia");
        Assert.True(cookie.Expires > DateTimeOffset.UtcNow);
        using var client = _app.Client(cookie);
        using var csrf = await client.GetAsync("/api/auth/csrf", Token);
        AssertCors(csrf);
        var csrfCookie = SetCookieHeaderValue.Parse(csrf.Headers.GetValues("Set-Cookie").Single());
        AssertHostCookie(csrfCookie, "__Host-Klasownia-CSRF");
        var token = (await csrf.Content.ReadFromJsonAsync<Csrf>(Token))!.Token;
        client.DefaultRequestHeaders.Add(CsrfHeader, token);
        using var logout = await client.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        var cleared = logout.Headers.GetValues("Set-Cookie").Select(value => SetCookieHeaderValue.Parse(value)).ToArray();
        Assert.Contains(cleared, c => c.Name == cookie.Name && c.Expires < DateTimeOffset.UtcNow);
        Assert.Contains(cleared, c => c.Name == csrfCookie.Name && c.Expires < DateTimeOffset.UtcNow);

        using var replay = _app.Client(cookie);
        using var denied = await replay.GetAsync(Devices, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        _app.AssertNotLogged(cookie.Value.ToString(), csrfCookie.Value.ToString(), token);
    }

    [Fact]
    public async Task DevicesCanRevokePeersButCannotSeeOrRevokeAnotherWorkspaceAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var first = _app.Client(await _app.IssueAsync(workspace));
        var jar = new CookieContainer();
        using var peer = _app.Client(await _app.IssueAsync(workspace), jar);
        using var other = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        var firstId = Assert.Single(await ListAsync(first), d => d.IsCurrent).Id;
        var otherId = Assert.Single(await ListAsync(other)).Id;
        var devices = await ListAsync(peer);
        Assert.Equal(2, devices.Length);
        Assert.Equal(firstId, Assert.Single(devices, d => !d.IsCurrent).Id);
        var token = await CsrfAsync(peer);
        peer.DefaultRequestHeaders.Add(CsrfHeader, token);
        using var forbidden = await peer.DeleteAsync($"{Devices}/{otherId}", Token);
        Assert.Equal(HttpStatusCode.NotFound, forbidden.StatusCode);
        Assert.Equal(otherId, Assert.Single(await ListAsync(other)).Id);
        using var revoked = await peer.DeleteAsync($"{Devices}/{firstId}", Token);
        Assert.Equal(HttpStatusCode.NoContent, revoked.StatusCode);
        using var denied = await first.GetAsync(Devices, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        Assert.True(Assert.Single(await ListAsync(peer)).IsCurrent);
        _app.AssertNotLogged(token, jar);
    }

    [Fact]
    public async Task OnlyOneOfTwoCompetingPeerRevocationsCanSucceedAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var first = _app.Client(await _app.IssueAsync(workspace));
        using var second = _app.Client(await _app.IssueAsync(workspace));
        var devices = await ListAsync(first);
        var firstId = Assert.Single(devices, d => d.IsCurrent).Id;
        var secondId = Assert.Single(devices, d => !d.IsCurrent).Id;
        first.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(first));
        second.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(second));

        var responses = await Task.WhenAll(first.DeleteAsync($"{Devices}/{secondId}", Token),
            second.DeleteAsync($"{Devices}/{firstId}", Token));
        using var firstResponse = responses[0];
        using var secondResponse = responses[1];
        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.NoContent);
        Assert.Single(responses, r => r.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Unauthorized);
        var survivor = firstResponse.IsSuccessStatusCode ? first : second;
        Assert.True(Assert.Single(await ListAsync(survivor)).IsCurrent);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task FailedSignInOrCommitLeavesNoCookieOrSlotAsync(bool failCommit)
    {
        var workspace = await _app.CreateWorkspaceAsync();
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        context.Request.Scheme = ApiOrigin.Scheme;
        _app.FailNextSignIn(failCommit);
        var expected = failCommit ? typeof(SqliteException) : typeof(InvalidOperationException);
        await Assert.ThrowsAsync(expected, () => TestApi.IssueBrowserAsync(context, workspace));
        Assert.Equal(0, context.Response.Headers.SetCookie.Count);
        Assert.False(await db.DeviceSessions.AnyAsync(Token));
    }

    [Fact]
    public async Task OnlyOneCompetingIssuerGetsTheLastSlotUntilLogoutAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var first = _app.Client(await _app.IssueAsync(workspace));
        for (var i = 1; i < 19; i++)
        {
            Assert.NotNull(await _app.IssueAsync(workspace));
        }
        var contenders = await Task.WhenAll(Task.Run(() => _app.IssueAsync(workspace), Token),
            Task.Run(() => _app.IssueAsync(workspace), Token));
        Assert.Equal(1, contenders.Count(cookie => cookie is not null));
        Assert.Equal(20, (await ListAsync(first)).Length);
        Assert.NotNull(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        first.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(first));
        using var response = await first.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.NotNull(await _app.IssueAsync(workspace));
    }

    [Fact]
    public async Task RemovingAWorkspaceStopsBothExistingAndNewSessionsAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var client = _app.Client(await _app.IssueAsync(workspace));
        Assert.Single(await ListAsync(client));
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.Workspaces.ExecuteDeleteAsync(Token);
        using var denied = await client.GetAsync(Devices, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        Assert.Null(await _app.IssueAsync(workspace));
    }

    private static void AssertHostCookie(SetCookieHeaderValue? cookie, string name)
    {
        Assert.NotNull(cookie);
        Assert.Equal(name, cookie.Name.ToString());
        Assert.False(cookie.Domain.HasValue);
        Assert.Equal("/", cookie.Path.ToString());
        Assert.True(cookie.Secure);
        Assert.True(cookie.HttpOnly);
        Assert.Equal(Microsoft.Net.Http.Headers.SameSiteMode.Lax, cookie.SameSite);
    }
}
