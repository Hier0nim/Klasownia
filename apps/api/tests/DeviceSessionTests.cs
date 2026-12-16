using System.Net;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Klasownia.Api.Auth;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Mvc.Testing.Handlers;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;
using Xunit;

namespace Klasownia.Api.Tests;

public sealed partial class DeviceSessionTests : IAsyncDisposable
{
    private const string WebOrigin = "https://klasownia.pl";
    private const string Devices = "/api/auth/devices";
    private const string Logout = "/api/auth/logout";
    private const string CsrfHeader = "X-CSRF-Token";
    private static readonly Uri Api = new("https://api.klasownia.pl");
    private static CancellationToken Token => TestContext.Current.CancellationToken;
    private readonly DirectoryInfo _directory = Directory.CreateTempSubdirectory();
    private readonly TestLog _log = new();
    private ApiFactory _factory;

    public DeviceSessionTests()
    {
        _factory = CreateFactory();
    }

    private ApiFactory CreateFactory() => new($"Data Source={_directory.FullName}/test.db;Pooling=False",
        _directory.CreateSubdirectory("keys").FullName, _log, _clock);

    public async ValueTask DisposeAsync()
    {
        await _factory.DisposeAsync();
        _directory.Delete(recursive: true);
    }

    [Theory]
    [InlineData("192.0.2.1", "192.0.2.1", HttpStatusCode.OK)]
    [InlineData("192.0.2.1", "127.0.0.1", HttpStatusCode.Forbidden)]
    [InlineData(null, "192.0.2.1", HttpStatusCode.Forbidden)]
    public async Task OnlyTheConfiguredProxyCanForwardHttpsAsync(string? proxy, string remote, HttpStatusCode expected)
    {
        await using var factory = _factory.WithWebHostBuilder(builder =>
        {
            if (proxy is not null)
            {
                builder.UseSetting("KnownProxy", proxy);
            }
        });
        var response = await factory.Server.SendAsync(context =>
        {
            context.Connection.RemoteIpAddress = IPAddress.Parse(remote);
            context.Request.Scheme = "http";
            context.Request.Method = "GET";
            context.Request.Path = "/api/auth/csrf";
            context.Request.Headers.Origin = WebOrigin;
            context.Request.Headers["X-Forwarded-Proto"] = "https";
        }, Token);
        Assert.Equal((int)expected, response.Response.StatusCode);
    }

    [Theory]
    [InlineData("http://localhost:5173")]
    [InlineData("https://localhost:5173/path")]
    [InlineData("https://*.example.com")]
    public async Task InvalidWebOriginStopsStartupAsync(string origin)
    {
        await using var factory = _factory.WithWebHostBuilder(builder => builder.UseSetting("WebOrigin", origin));
        var error = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains("WebOrigin", error.Message);
    }

    [Fact]
    public async Task AnonymousWritesNeedTheConfiguredOriginAndTokenBeforeDispatchAsync()
    {
        const string origin = "https://localhost:5173";
        await using var factory = _factory.WithWebHostBuilder(builder => builder.UseSetting("WebOrigin", origin));
        using var client = factory.CreateDefaultClient(Api, new CookieContainerHandler());
        client.DefaultRequestHeaders.Add("Origin", origin);
        using var csrf = await client.GetAsync("/api/auth/csrf", Token);
        Assert.Equal(origin, csrf.Headers.GetValues("Access-Control-Allow-Origin").Single());
        var token = (await csrf.Content.ReadFromJsonAsync<Csrf>(Token))!.Token;

        // The GET-only route returns 405 only after the anonymous write passes CSRF checks.
        using var missing = await client.PostAsync("/api/auth/csrf", null, Token);
        Assert.Equal(HttpStatusCode.Forbidden, missing.StatusCode);
        client.DefaultRequestHeaders.Add(CsrfHeader, token);
        using var valid = await client.PostAsync("/api/auth/csrf", null, Token);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, valid.StatusCode);
        client.DefaultRequestHeaders.Remove("Origin");
        client.DefaultRequestHeaders.Add("Origin", WebOrigin);
        using var wrongOrigin = await client.PostAsync("/api/auth/csrf", null, Token);
        Assert.Equal(HttpStatusCode.Forbidden, wrongOrigin.StatusCode);
    }

    [Fact]
    public async Task HealthDoesNotAuthenticateCookiesWhenTheDatabaseFailsAsync()
    {
        using var client = Client(await IssueAsync(await CreateWorkspaceAsync()));
        Assert.Single(await ListAsync(client));
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.Database.ExecuteSqlRawAsync("DROP TABLE Workspaces;", Token);
        using var response = await client.GetAsync("/api/health", Token);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Empty(await response.Content.ReadAsStringAsync(Token));
    }

    [Fact]
    public async Task CredentialedPreflightAllowsTheWebOriginWithoutAuthenticationAsync()
    {
        using var client = Client();
        using var request = new HttpRequestMessage(HttpMethod.Options, Devices + "/" + Guid.NewGuid());
        request.Headers.Add("Access-Control-Request-Method", "DELETE");
        request.Headers.Add("Access-Control-Request-Headers", CsrfHeader);
        using var response = await client.SendAsync(request, Token);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        AssertCors(response);
        Assert.Contains("DELETE", response.Headers.GetValues("Access-Control-Allow-Methods").Single());
        Assert.Contains(CsrfHeader, response.Headers.GetValues("Access-Control-Allow-Headers").Single());

        using var anonymous = await client.GetAsync(Devices, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        AssertCors(anonymous);
        using var logout = await client.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, logout.StatusCode);
    }

    [Fact]
    public async Task PersistentCookieSurvivesApiRestartAsync()
    {
        var cookie = await IssueAsync(await CreateWorkspaceAsync());
        await _factory.DisposeAsync();
        _factory = CreateFactory();
        using var client = Client(cookie);
        Assert.True(Assert.Single(await ListAsync(client)).IsCurrent);
    }

    [Fact]
    public async Task LogoutInvalidatesEvenACopiedPersistentCookieWithoutLoggingCredentialsAsync()
    {
        var cookie = await IssueAsync(await CreateWorkspaceAsync());
        Assert.NotNull(cookie);
        AssertHostCookie(cookie, "__Host-Klasownia");
        Assert.True(cookie.Expires > DateTimeOffset.UtcNow);
        using var client = Client(cookie);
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

        using var replay = Client(cookie);
        using var denied = await replay.GetAsync(Devices, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        AssertNotLogged(cookie.Value.ToString(), csrfCookie.Value.ToString(), token);
    }

    [Fact]
    public async Task DevicesCanRevokePeersButCannotSeeOrRevokeAnotherWorkspaceAsync()
    {
        var workspace = await CreateWorkspaceAsync();
        using var first = Client(await IssueAsync(workspace));
        var jar = new CookieContainer();
        using var peer = Client(await IssueAsync(workspace), jar);
        using var other = Client(await IssueAsync(await CreateWorkspaceAsync()));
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
        AssertNotLogged(token, jar);
    }

    [Fact]
    public async Task OnlyOneOfTwoCompetingPeerRevocationsCanSucceedAsync()
    {
        var workspace = await CreateWorkspaceAsync();
        using var first = Client(await IssueAsync(workspace));
        using var second = Client(await IssueAsync(workspace));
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
    [InlineData("http://klasownia.pl")]
    [InlineData("https://klasownia.pl:8443")]
    [InlineData("https://other.klasownia.pl")]
    [InlineData("https://klasownia.pl.example")]
    [InlineData("null")]
    [InlineData(null)]
    public async Task WritesNeedTheExactWebOriginEvenWithValidCsrfAsync(string? origin)
    {
        using var client = Client(await IssueAsync(await CreateWorkspaceAsync()));
        client.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(client));
        client.DefaultRequestHeaders.Remove("Origin");
        if (origin is not null)
        {
            client.DefaultRequestHeaders.Add("Origin", origin);
            using var read = await client.GetAsync(Devices, Token);
            Assert.Equal(HttpStatusCode.Forbidden, read.StatusCode);
            Assert.False(read.Headers.Contains("Access-Control-Allow-Origin"));
        }
        using var denied = await client.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        Assert.False(denied.Headers.Contains("Access-Control-Allow-Origin"));
        client.DefaultRequestHeaders.Remove("Origin");
        client.DefaultRequestHeaders.Add("Origin", WebOrigin);
        Assert.Single(await ListAsync(client));
    }

    [Fact]
    public async Task BothWritesRejectMissingOrMismatchedAntiforgeryTokensAsync()
    {
        var workspace = await CreateWorkspaceAsync();
        var jar = new CookieContainer();
        using var client = Client(await IssueAsync(workspace), jar);
        var firstId = Assert.Single(await ListAsync(client)).Id;
        var token = await CsrfAsync(client);
        using var logout = await client.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.Forbidden, logout.StatusCode);

        // Keep the antiforgery cookie and token but switch to a different device.
        var peer = await IssueAsync(workspace);
        Assert.NotNull(peer);
        jar.SetCookies(Api, peer.ToString());
        client.DefaultRequestHeaders.Add(CsrfHeader, token);
        using var revoke = await client.DeleteAsync($"{Devices}/{firstId}", Token);
        Assert.Equal(HttpStatusCode.Forbidden, revoke.StatusCode);
        var devices = await ListAsync(client);
        Assert.Equal(2, devices.Length);
        Assert.Equal(firstId, Assert.Single(devices, d => !d.IsCurrent).Id);
        AssertNotLogged(token, jar);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task FailedSignInOrCommitLeavesNoCookieOrSlotAsync(bool failCommit)
    {
        var workspace = await CreateWorkspaceAsync();
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        context.Request.Scheme = Api.Scheme;
        var sessions = scope.ServiceProvider.GetRequiredService<DeviceSessions>();
        FailNextSignIn(failCommit);
        var expected = failCommit ? typeof(SqliteException) : typeof(InvalidOperationException);
        await Assert.ThrowsAsync(expected, () => sessions.TrySignInAsync(context, workspace, Token));
        Assert.Equal(0, context.Response.Headers.SetCookie.Count);
        Assert.False(await db.DeviceSessions.AnyAsync(Token));
    }

    private void FailNextSignIn(bool failCommit)
    {
        var options = _factory.Services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>()
            .Get(CookieAuthenticationDefaults.AuthenticationScheme);
        var original = options.Events.OnSignedIn;
        options.Events.OnSignedIn = async signedIn =>
        {
            options.Events.OnSignedIn = original;
            Assert.Equal(1, signedIn.Response.Headers.SetCookie.Count);
            if (!failCommit)
            {
                throw new InvalidOperationException("Synthetic cookie failure");
            }
            var db = signedIn.HttpContext.RequestServices.GetRequiredService<KlasowniaDbContext>();
            // Defer this foreign-key violation to the SQLite commit.
            await db.Database.ExecuteSqlRawAsync("""
                PRAGMA defer_foreign_keys=ON;
                UPDATE DeviceSessions SET WorkspaceId='missing';
                """, Token);
        };
    }

    [Fact]
    public async Task OnlyOneCompetingIssuerGetsTheLastSlotUntilLogoutAsync()
    {
        var workspace = await CreateWorkspaceAsync();
        using var first = Client(await IssueAsync(workspace));
        for (var i = 1; i < 19; i++)
        {
            Assert.NotNull(await IssueAsync(workspace));
        }
        var contenders = await Task.WhenAll(Task.Run(() => IssueAsync(workspace), Token),
            Task.Run(() => IssueAsync(workspace), Token));
        Assert.Equal(1, contenders.Count(cookie => cookie is not null));
        Assert.Equal(20, (await ListAsync(first)).Length);
        Assert.NotNull(await IssueAsync(await CreateWorkspaceAsync()));
        first.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(first));
        using var response = await first.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.NotNull(await IssueAsync(workspace));
    }

    [Fact]
    public async Task RemovingAWorkspaceStopsBothExistingAndNewSessionsAsync()
    {
        var workspace = await CreateWorkspaceAsync();
        using var client = Client(await IssueAsync(workspace));
        Assert.Single(await ListAsync(client));
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.Workspaces.ExecuteDeleteAsync(Token);
        using var denied = await client.GetAsync(Devices, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        Assert.Null(await IssueAsync(workspace));
    }

    private void AssertNotLogged(string token, CookieContainer jar)
    {
        var cookies = jar.GetCookies(Api);
        AssertNotLogged(token, cookies["__Host-Klasownia"]!.Value, cookies["__Host-Klasownia-CSRF"]!.Value);
    }

    private void AssertNotLogged(params string[] secrets)
    {
        Assert.NotEmpty(_log.Messages);
        foreach (var secret in secrets)
        {
            // Six digits can also occur inside timestamps and opaque request IDs.
            var leaked = secret.Length == 6 && secret.All(char.IsAsciiDigit)
                ? _log.Messages.Any(message => Regex.IsMatch(message, $@"\b{secret}\b"))
                : _log.Messages.Any(message => message.Contains(secret));
            Assert.False(leaked);
        }
    }

    private static void AssertCors(HttpResponseMessage response)
    {
        Assert.Equal(WebOrigin, response.Headers.GetValues("Access-Control-Allow-Origin").Single());
        Assert.Equal("true", response.Headers.GetValues("Access-Control-Allow-Credentials").Single());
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

    private async Task<Guid> CreateWorkspaceAsync()
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var workspace = new Workspace(Guid.NewGuid()) { CreatedAt = DateTimeOffset.UtcNow };
        db.Workspaces.Add(workspace);
        await db.SaveChangesAsync(Token);
        return workspace.Id;
    }

    private async Task<SetCookieHeaderValue?> IssueAsync(Guid workspaceId)
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        context.Request.Scheme = Api.Scheme;
        context.Request.Host = new HostString(Api.Host);
        var sessions = scope.ServiceProvider.GetRequiredService<DeviceSessions>();
        if (!await sessions.TrySignInAsync(context, workspaceId, Token))
        {
            Assert.Equal(0, context.Response.Headers.SetCookie.Count);
            return null;
        }
        return SetCookieHeaderValue.Parse(context.Response.Headers.SetCookie.Single());
    }

    private HttpClient Client(SetCookieHeaderValue? cookie = null, CookieContainer? jar = null,
        WebApplicationFactory<Program>? factory = null)
    {
        jar ??= new CookieContainer();
        if (cookie is not null)
        {
            jar.SetCookies(Api, cookie.ToString());
        }
        var client = (factory ?? _factory).CreateDefaultClient(Api, new CookieContainerHandler(jar));
        client.DefaultRequestHeaders.Add("Origin", WebOrigin);
        return client;
    }

    private static async Task<string> CsrfAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<Csrf>("/api/auth/csrf", Token))!.Token;

    private static async Task<Device[]> ListAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<Device[]>(Devices, Token))!;

    private sealed record Csrf(string Token);
    private sealed record Device(Guid Id, bool IsCurrent);
}
