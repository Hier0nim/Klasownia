using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using Klasownia.Api.Tests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.PairingRequests;

namespace Klasownia.Api.Tests.Auth;

public sealed class RecoveryTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    private const string GenerateKey = "/api/auth/recovery/generate";
    private const string UseKey = "/api/auth/recovery/use";
    private const string KeyMediaType = "application/octet-stream";

    [Fact]
    public async Task KeySurvivesRestartAndRecoversOnlyItsWorkspaceWithoutRevokingDevicesAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        var original = await _app.IssueAsync(workspace);
        var other = await _app.IssueAsync(await _app.CreateWorkspaceAsync());
        using var issuer = _app.Client(original);
        var file = await GenerateAsync(issuer);
        Assert.Equal(76, file.Length);
        Assert.True(file.AsSpan().StartsWith("KLASOWNIA-1:"u8));
        var secret = Encoding.ASCII.GetString(file, 12, 64);
        Assert.True(secret.All(char.IsAsciiHexDigitUpper));
        await using (var scope = _app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            var stored = await db.Workspaces.SingleAsync(w => w.Id == workspace, Token);
            Assert.Equal(SHA256.HashData(file), stored.RecoveryKeyHash);
        }
        await _app.RestartAsync();
        using var teacher = _app.Client(original);
        using var isolated = _app.Client(other);
        using var restored = _app.Client();
        using var replay = _app.Client();
        Assert.Equal(HttpStatusCode.Conflict, await RecoverAsync(isolated, file));
        Assert.Equal(HttpStatusCode.NoContent, await RecoverAsync(restored, file));
        Assert.Equal(HttpStatusCode.NotFound, await RecoverAsync(replay, file));
        Assert.Single(await ListAsync(isolated));
        var devices = await ListAsync(teacher);
        Assert.Equal(2, devices.Length);
        var restoredId = Assert.Single(devices, d => !d.IsCurrent).Id;
        Assert.Equal(restoredId, Assert.Single(await ListAsync(restored), d => d.IsCurrent).Id);
        _app.AssertNotLogged(secret, Convert.ToBase64String(file));

        var replacement = await GenerateAsync(restored);
        teacher.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(teacher));
        using var revoke = await teacher.DeleteAsync($"{Devices}/{restoredId}", Token);
        Assert.Equal(HttpStatusCode.NoContent, revoke.StatusCode);
        using var denied = await restored.PostAsync(GenerateKey, null, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, await RecoverAsync(replay, replacement));
    }

    [Fact]
    public async Task RecoveryWorksAfterTheLastLogoutButNotAfterWorkspaceDeletionAsync()
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        var file = await GenerateAsync(teacher);
        teacher.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(teacher));
        using var logout = await teacher.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);

        using var restored = _app.Client();
        Assert.Equal(HttpStatusCode.NoContent, await RecoverAsync(restored, file));
        Assert.Single(await ListAsync(restored));
        var replacement = await GenerateAsync(restored);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.Workspaces.ExecuteDeleteAsync(Token);
        using var another = _app.Client();
        Assert.Equal(HttpStatusCode.NotFound, await RecoverAsync(another, replacement));
        Assert.False(await db.Workspaces.AnyAsync(Token));
    }

    [Fact]
    public async Task ConcurrentRedemptionsCommitExactlyOneSessionAsync()
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        var file = await GenerateAsync(teacher);
        using var first = _app.Client();
        using var second = _app.Client();
        var results = await Task.WhenAll(RecoverAsync(first, file), RecoverAsync(second, file));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.NotFound], results.Order());
        Assert.Equal(2, (await ListAsync(teacher)).Length);
        var loser = results[0] == HttpStatusCode.NoContent ? second : first;
        Assert.Equal(HttpStatusCode.NotFound, await RecoverAsync(loser, file));
    }

    [Fact]
    public async Task ConcurrentRotationsLeaveOnlyTheLastCommittedKeyValidAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var teacher = _app.Client(await _app.IssueAsync(workspace));
        using var peer = _app.Client(await _app.IssueAsync(workspace));
        var old = await GenerateAsync(teacher);
        var files = await Task.WhenAll(GenerateAsync(teacher), GenerateAsync(peer));
        using var first = _app.Client();
        using var second = _app.Client();
        Assert.Equal(HttpStatusCode.NotFound, await RecoverAsync(first, old));
        var results = await Task.WhenAll(RecoverAsync(first, files[0]), RecoverAsync(second, files[1]));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.NotFound], results.Order());
        Assert.Equal(3, (await ListAsync(teacher)).Length);
        Assert.Equal(3, (await ListAsync(peer)).Length);
    }

    [Fact]
    public async Task RacingRedemptionCannotEraseAReplacementKeyAsync()
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var first = _app.Client();
        using var second = _app.Client();
        var old = await GenerateAsync(teacher);
        var redemption = RecoverAsync(first, old);
        var replacement = GenerateAsync(teacher);
        await Task.WhenAll(redemption, replacement);
        Assert.True(await redemption is HttpStatusCode.NoContent or HttpStatusCode.NotFound);
        Assert.Equal(HttpStatusCode.NotFound, await RecoverAsync(second, old));
        Assert.Equal(HttpStatusCode.NoContent, await RecoverAsync(second, await replacement));
    }

    [Fact]
    public async Task RecoveryAndPairingCannotBothSignInTheSameAnonymousBrowserAsync()
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        var jar = new CookieContainer();
        using var browser = _app.Client(jar: jar);
        var pairing = await ReviewAsync(teacher, await StartAsync(browser));
        await PostAsync(teacher, "approve", new { pairing.ReviewToken });
        var file = await GenerateAsync(teacher);
        var snapshot = new CookieContainer();
        snapshot.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var tab = _app.Client(jar: snapshot);
        var results = await Task.WhenAll(RecoverAsync(browser, file), SendAsync(tab, "complete", new { pairing.Id }));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.Conflict], results.Order());
        Assert.Equal(2, (await ListAsync(teacher)).Length);
        using var another = _app.Client();
        var expected = results[0] == HttpStatusCode.Conflict ? HttpStatusCode.NoContent : HttpStatusCode.NotFound;
        Assert.Equal(expected, await RecoverAsync(another, file));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task FailedRecoveryRollsBackConsumptionAndPermitsRetryAsync(bool failCommit)
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var browser = _app.Client();
        var file = await GenerateAsync(teacher);
        _app.FailNextSignIn(failCommit);
        Assert.Equal(HttpStatusCode.InternalServerError, await RecoverAsync(browser, file));
        Assert.Single(await ListAsync(teacher));
        Assert.Equal(HttpStatusCode.NoContent, await RecoverAsync(browser, file));
        _app.AssertNotLogged(Encoding.ASCII.GetString(file, 12, 64));
    }

    [Theory]
    [InlineData(20)]
    [InlineData(2)]
    public async Task FullWorkspaceDoesNotConsumeKeyOrEvictAnotherDeviceAsync(int limit)
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var teacher = _app.Client(await _app.IssueAsync(workspace));
        await using var factory = limit == 2 ? _app.TwoDeviceFactory() : null;
        using var browser = _app.Client(factory: factory);
        for (var i = 1; i < limit; i++)
        {
            Assert.NotNull(await _app.IssueAsync(workspace));
        }
        var file = await GenerateAsync(teacher);
        using var denied = await RecoveryPostAsync(browser, UseKey, KeyBody(file));
        await AssertDeviceLimitAsync(denied, limit);
        var devices = await ListAsync(teacher);
        Assert.Equal(limit, devices.Length);
        var id = devices.First(d => !d.IsCurrent).Id;
        teacher.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(teacher));
        using var revoke = await teacher.DeleteAsync($"{Devices}/{id}", Token);
        Assert.Equal(HttpStatusCode.NoContent, revoke.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, await RecoverAsync(browser, file));
    }

    [Fact]
    public async Task NeitherMissingCsrfNorAnonymousGenerationCanReplaceOrConsumeAKeyAsync()
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var browser = _app.Client();
        var file = await GenerateAsync(teacher);
        using var anonymous = await browser.PostAsync(GenerateKey, null, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        using var rotation = await teacher.PostAsync(GenerateKey, null, Token);
        Assert.Equal(HttpStatusCode.Forbidden, rotation.StatusCode);
        using var denied = await browser.PostAsync(UseKey, KeyBody(file), Token);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, await RecoverAsync(browser, file));
    }

    [Theory]
    [InlineData("wrong-prefix", HttpStatusCode.BadRequest)]
    [InlineData("invalid-hex", HttpStatusCode.BadRequest)]
    [InlineData("truncated", HttpStatusCode.BadRequest)]
    [InlineData("extra-byte", HttpStatusCode.RequestEntityTooLarge)]
    [InlineData("chunked", HttpStatusCode.RequestEntityTooLarge)]
    [InlineData("wrong-type", HttpStatusCode.UnsupportedMediaType)]
    public async Task MalformedFilesCannotConsumeAnExistingKeyAsync(string variant, HttpStatusCode expected)
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var browser = _app.Client();
        var file = await GenerateAsync(teacher);
        var invalid = file.ToArray();
        switch (variant)
        {
            case "wrong-prefix": invalid[0] = 0; break;
            case "invalid-hex": invalid[^1] = (byte)'G'; break;
            case "truncated": invalid = file[..^1]; break;
            case "extra-byte":
            case "chunked": invalid = [.. file, 0]; break;
        }
        using var request = new HttpRequestMessage(HttpMethod.Post, UseKey) { Content = KeyBody(invalid) };
        request.Headers.Add(CsrfHeader, await CsrfAsync(browser));
        if (variant == "chunked")
        {
            request.Headers.TransferEncodingChunked = true;
        }
        if (variant == "wrong-type")
        {
            request.Content.Headers.ContentType = new MediaTypeHeaderValue("text/plain");
        }
        using var response = await browser.SendAsync(request, Token);
        Assert.Equal(expected, response.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, await RecoverAsync(browser, file));
    }

    [Fact]
    public async Task GenerationAndUseHaveSeparateFiveAttemptBudgetsAsync()
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var browser = _app.Client();
        for (var i = 0; i < 5; i++)
        {
            var file = await GenerateAsync(teacher);
            file[^1] = file[^1] == '0' ? (byte)'1' : (byte)'0';
            Assert.Equal(HttpStatusCode.NotFound, await RecoverAsync(browser, file));
        }
        using var replacement = await RecoveryPostAsync(teacher, GenerateKey, null);
        Assert.Equal(HttpStatusCode.TooManyRequests, replacement.StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, await RecoverAsync(browser, []));
    }

    private static async Task<byte[]> GenerateAsync(HttpClient client)
    {
        using var response = await RecoveryPostAsync(client, GenerateKey, null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.Equal(KeyMediaType, response.Content.Headers.ContentType?.MediaType);
        Assert.Equal("klasownia.klucz", response.Content.Headers.ContentDisposition?.FileNameStar);
        return await response.Content.ReadAsByteArrayAsync(Token);
    }

    private static async Task<HttpStatusCode> RecoverAsync(HttpClient client, byte[] file)
    {
        using var response = await RecoveryPostAsync(client, UseKey, KeyBody(file));
        if (response.IsSuccessStatusCode)
        {
            Assert.True(response.Headers.CacheControl?.NoStore);
        }
        return response.StatusCode;
    }

    private static ByteArrayContent KeyBody(byte[] file) => new(file)
    {
        Headers = { ContentType = new MediaTypeHeaderValue(KeyMediaType) },
    };

    private static async Task<HttpResponseMessage> RecoveryPostAsync(HttpClient client, string path, HttpContent? body)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = body };
        request.Headers.Add(CsrfHeader, await CsrfAsync(client));
        return await client.SendAsync(request, Token);
    }
}
