using System.Net;
using System.Net.Http.Json;
using Klasownia.Api.Tests.Support;
using Microsoft.AspNetCore.Mvc.Testing.Handlers;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;

namespace Klasownia.Api.Tests.Auth;

public sealed class BrowserAccessTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Theory]
    [InlineData(null, HttpStatusCode.Forbidden)]
    [InlineData("https://other.example", HttpStatusCode.Forbidden)]
    [InlineData(WebOrigin, HttpStatusCode.Unauthorized)]
    public async Task ChangeStreamRequiresWebOriginAndDeviceAsync(string? origin, HttpStatusCode expected)
    {
        using var client = _app.Client();
        client.DefaultRequestHeaders.Remove("Origin");
        if (origin is not null)
        {
            client.DefaultRequestHeaders.Add("Origin", origin);
        }
        using var response = await client.GetAsync("/api/changes", Token);
        Assert.Equal(expected, response.StatusCode);
    }

    [Fact]
    public async Task PlainConnectCannotBypassAntiforgeryAsync()
    {
        using var client = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var request = new HttpRequestMessage(HttpMethod.Connect, "/api/changes");
        using var response = await client.SendAsync(request, Token);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Theory]
    [InlineData("192.0.2.1", "192.0.2.1", HttpStatusCode.OK)]
    [InlineData("192.0.2.1", "127.0.0.1", HttpStatusCode.Forbidden)]
    [InlineData(null, "192.0.2.1", HttpStatusCode.Forbidden)]
    public async Task OnlyTheConfiguredProxyCanForwardHttpsAsync(string? proxy, string remote, HttpStatusCode expected)
    {
        await using var factory = _app.Factory.WithWebHostBuilder(builder =>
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
        await using var factory = _app.Factory.WithWebHostBuilder(builder => builder.UseSetting("WebOrigin", origin));
        var error = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains("WebOrigin", error.Message);
    }

    [Fact]
    public async Task AnonymousWritesNeedTheConfiguredOriginAndTokenBeforeDispatchAsync()
    {
        const string origin = "https://localhost:5173";
        await using var factory = _app.Factory.WithWebHostBuilder(builder => builder.UseSetting("WebOrigin", origin));
        using var client = factory.CreateDefaultClient(ApiOrigin, new CookieContainerHandler());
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
    public async Task CredentialedPreflightAllowsTheWebOriginWithoutAuthenticationAsync()
    {
        using var client = _app.Client();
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

    [Theory]
    [InlineData("http://klasownia.pl")]
    [InlineData("https://klasownia.pl:8443")]
    [InlineData("https://other.klasownia.pl")]
    [InlineData("https://klasownia.pl.example")]
    [InlineData("null")]
    [InlineData(null)]
    public async Task WritesNeedTheExactWebOriginEvenWithValidCsrfAsync(string? origin)
    {
        using var client = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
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
        var workspace = await _app.CreateWorkspaceAsync();
        var jar = new CookieContainer();
        using var client = _app.Client(await _app.IssueAsync(workspace), jar);
        var firstId = Assert.Single(await ListAsync(client)).Id;
        var token = await CsrfAsync(client);
        using var logout = await client.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.Forbidden, logout.StatusCode);

        // Keep the antiforgery cookie and token but switch to a different device.
        var peer = await _app.IssueAsync(workspace);
        Assert.NotNull(peer);
        jar.SetCookies(ApiOrigin, peer.ToString());
        client.DefaultRequestHeaders.Add(CsrfHeader, token);
        using var revoke = await client.DeleteAsync($"{Devices}/{firstId}", Token);
        Assert.Equal(HttpStatusCode.Forbidden, revoke.StatusCode);
        var devices = await ListAsync(client);
        Assert.Equal(2, devices.Length);
        Assert.Equal(firstId, Assert.Single(devices, d => !d.IsCurrent).Id);
        _app.AssertNotLogged(token, jar);
    }
}
