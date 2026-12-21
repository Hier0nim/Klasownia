using System.Net;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Klasownia.Api.Auth;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Mvc.Testing.Handlers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;

namespace Klasownia.Api.Tests.Support;

/// <summary>Each test owns its database, key directory, clock and captured log across host restarts.</summary>
internal sealed class TestApi : IAsyncDisposable
{
    private readonly DirectoryInfo _directory = Directory.CreateTempSubdirectory();
    internal TestLog Log { get; } = new();
    internal TestClock Clock { get; } = new();
    internal ApiFactory Factory { get; private set; }

    internal TestApi()
    {
        Factory = CreateFactory();
    }

    internal async Task RestartAsync()
    {
        await Factory.DisposeAsync();
        Factory = CreateFactory();
    }

    /// <summary>Copy a stopped test database and its key ring into a fresh, isolated test host.</summary>
    internal async Task CopyToAsync(TestApi destination)
    {
        await Factory.DisposeAsync();
        File.Copy(Path.Combine(_directory.FullName, "test.db"), Path.Combine(destination._directory.FullName, "test.db"));
        foreach (var key in _directory.CreateSubdirectory("keys").GetFiles())
        {
            key.CopyTo(Path.Combine(destination._directory.FullName, "keys", key.Name));
        }
        Factory = CreateFactory();
    }

    internal ApiFactory CreateFactory() => new($"Data Source={_directory.FullName}/test.db;Pooling=False",
        _directory.CreateSubdirectory("keys").FullName, Log, Clock);

    public async ValueTask DisposeAsync()
    {
        await Factory.DisposeAsync();
        _directory.Delete(recursive: true);
    }

    internal WebApplicationFactory<Program> TwoDeviceFactory() =>
        Factory.WithWebHostBuilder(builder => builder.UseSetting("SyncLimits:Devices", "2"));

    internal async Task<Guid> CreateWorkspaceAsync()
    {
        await using var scope = Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var workspace = new Workspace(Guid.NewGuid()) { CreatedAt = DateTimeOffset.UtcNow };
        db.Workspaces.Add(workspace);
        await db.SaveChangesAsync(Token);
        return workspace.Id;
    }

    internal static async Task<IResult?> IssueBrowserAsync(DefaultHttpContext context, Guid workspaceId)
    {
        context.Request.Headers.Cookie = $"{BrowserAccess.CsrfCookie}={Guid.NewGuid():N}";
        var sessions = context.RequestServices.GetRequiredService<DeviceSessions>();
        var db = context.RequestServices.GetRequiredService<KlasowniaDbContext>();
        await using var transaction = await db.Database.BeginTransactionAsync(Token);
        return await sessions.TryBrowserSignInAsync(context, new DeviceSession { WorkspaceId = workspaceId }, transaction, Token);
    }

    internal async Task<SetCookieHeaderValue?> IssueAsync(Guid workspaceId)
    {
        await using var scope = Factory.Services.CreateAsyncScope();
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        context.Request.Scheme = ApiOrigin.Scheme;
        context.Request.Host = new HostString(ApiOrigin.Host);
        if (await IssueBrowserAsync(context, workspaceId) is not null)
        {
            Assert.Equal(0, context.Response.Headers.SetCookie.Count);
            return null;
        }
        return SetCookieHeaderValue.Parse(context.Response.Headers.SetCookie.Single());
    }

    internal HttpClient Client(SetCookieHeaderValue? cookie = null, CookieContainer? jar = null,
        WebApplicationFactory<Program>? factory = null)
    {
        jar ??= new CookieContainer();
        if (cookie is not null)
        {
            jar.SetCookies(ApiOrigin, cookie.ToString());
        }
        var client = (factory ?? Factory).CreateDefaultClient(ApiOrigin, new CookieContainerHandler(jar));
        client.DefaultRequestHeaders.Add("Origin", WebOrigin);
        return client;
    }

    internal async Task<HttpClient> SyncClientAsync(Guid id, WebApplicationFactory<Program>? factory = null,
        CookieContainer? jar = null)
    {
        var client = Client(await IssueAsync(id), jar, factory);
        client.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(client));
        return client;
    }

    internal void FailNextSignIn(bool failCommit)
    {
        var options = Factory.Services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>()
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

    internal void AssertNotLogged(string token, CookieContainer jar)
    {
        var cookies = jar.GetCookies(ApiOrigin);
        AssertNotLogged(token, cookies["__Host-Klasownia"]!.Value, cookies["__Host-Klasownia-CSRF"]!.Value);
    }

    internal void AssertNotLogged(params string[] secrets)
    {
        Assert.NotEmpty(Log.Messages);
        foreach (var secret in secrets)
        {
            // Six digits can also occur inside timestamps and opaque request IDs.
            var leaked = secret.Length == 6 && secret.All(char.IsAsciiDigit)
                ? Log.Messages.Any(message => Regex.IsMatch(message, $@"\b{secret}\b"))
                : Log.Messages.Any(message => message.Contains(secret));
            Assert.False(leaked);
        }
    }
}
