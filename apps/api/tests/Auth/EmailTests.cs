using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Klasownia.Api.Classes;
using Klasownia.Api.Tests.Support;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing.Handlers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;

namespace Klasownia.Api.Tests.Auth;

public sealed class EmailTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    private const string EmailRequest = "/api/auth/email/request";
    private const string EmailVerify = "/api/auth/email/verify";
    private const string Email = "teacher@example.invalid";

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task DevenvNeverContactsBrevoEvenWithCredentialsAsync(bool pickupExists)
    {
        var directory = Directory.CreateTempSubdirectory();
        try
        {
            await using var factory = _app.Factory.WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Devenv");
                builder.UseSetting("MailPickupPath", pickupExists ? directory.FullName : Path.Combine(directory.FullName, "missing"));
            });
            using var client = _app.Client(factory: factory);
            using var response = await EmailPostAsync(client, EmailRequest, new { email = Email, purpose = "sign-in" });
            Assert.Empty(_app.Factory.Mail.Messages);
            if (!pickupExists)
            {
                Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
                return;
            }
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var result = await response.Content.ReadFromJsonAsync<JsonElement>(Token);
            var file = Assert.Single(directory.GetFiles("*.txt"));
            var lines = await File.ReadAllLinesAsync(file.FullName, Token);
            Assert.Equal($"To: {Email}", lines[0]);
            Assert.Equal("Purpose: sign-in", lines[1]);
            var code = lines[2]["Code: ".Length..];
            await VerifyAsync(client, new EmailCode(result.GetProperty("id").GetGuid(), code));
            _app.AssertNotLogged(Email, code);
        }
        finally
        {
            directory.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task OnlySignInAcceptsADeviceNameAndTheHeadReportsLinkStatusAsync()
    {
        using var browser = _app.Client();
        var challenge = await RequestCodeAsync(browser);
        foreach (var deviceName in new[] { new string('a', 49), "name\n" })
        {
            using var invalid = await EmailPostAsync(browser, EmailVerify, new { challenge.Id, challenge.Code, deviceName });
            Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        }
        const string name = "Private device label";
        using var signedIn = await EmailPostAsync(browser, EmailVerify,
            new { challenge.Id, challenge.Code, deviceName = $"  {name}  " });
        Assert.Equal(HttpStatusCode.NoContent, signedIn.StatusCode);
        Assert.Equal(name, Assert.Single(await ListAsync(browser)).Name);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var session = await db.DeviceSessions.SingleAsync(Token);
        Assert.NotNull(session.ProtectedName);
        Assert.DoesNotContain(name, session.ProtectedName);
        var head = await browser.GetFromJsonAsync<JsonElement>(SyncRequests.SyncPath, Token);
        Assert.True(head.GetProperty("emailLinked").GetBoolean());
        Assert.DoesNotContain(Email, head.GetRawText());
        var link = await RequestCodeAsync(browser, Email, "link");
        using var denied = await EmailPostAsync(browser, EmailVerify, new { link.Id, link.Code, deviceName = "rename" });
        Assert.Equal(HttpStatusCode.BadRequest, denied.StatusCode);
        await VerifyAsync(browser, link);
        Assert.Equal(name, Assert.Single(await ListAsync(browser)).Name);
        _app.AssertNotLogged(name);
    }

    [Fact]
    public async Task VerifiedEmailOpensOneWorkspaceAcrossKeyRotationRestartAndLogoutAsync()
    {
        using var first = _app.Client();
        var challenge = await RequestCodeAsync(first);
        await using (var scope = _app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            Assert.False(await db.Workspaces.AnyAsync(Token));
            var stored = await db.EmailChallenges.SingleAsync(Token);
            Assert.Equal(32, stored.CodeHash!.Length);
            var lookup = await db.EmailLookupKeys.SingleAsync(Token);
            var provider = scope.ServiceProvider.GetRequiredService<IDataProtectionProvider>();
            var key = provider.CreateProtector("EmailLookupKey.v1").Unprotect(lookup.WrappedKey);
            try
            {
                Assert.Equal(32, key.Length);
                Assert.True(HMACSHA256.HashData(key, Encoding.ASCII.GetBytes(Email)).SequenceEqual(stored.EmailHash));
            }
            finally
            {
                CryptographicOperations.ZeroMemory(key);
            }
        }
        await VerifyAsync(first, challenge);
        var original = Assert.Single(await ListAsync(first));
        _app.AssertNotLogged(Email, challenge.Code, BrevoTransport.Key, BrevoTransport.ProviderError);
        var manager = _app.Factory.Services.GetRequiredService<IKeyManager>();
        var now = DateTimeOffset.UtcNow;
        manager.CreateNewKey(now, now.AddDays(90));
        await _app.RestartAsync();
        using var second = _app.Client();
        await VerifyAsync(second, await RequestCodeAsync(second, "Teacher@EXAMPLE.invalid"));
        Assert.Equal(original.Id, Assert.Single(await ListAsync(second), d => !d.IsCurrent).Id);
        second.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(second));
        using var logout = await second.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        using var denied = await second.GetAsync(Devices, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        second.DefaultRequestHeaders.Remove(CsrfHeader);
        await VerifyAsync(second, await RequestCodeAsync(second));
        Assert.Equal(2, (await ListAsync(second)).Length);
    }

    [Fact]
    public async Task LinkingPreservesExistingDevicesAndEncryptedClassesAndCannotChangeAddressAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var teacher = _app.Client(await _app.IssueAsync(id));
        using var peer = _app.Client(await _app.IssueAsync(id));
        var before = await ListAsync(teacher);
        await using (var scope = _app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            var workspace = await db.Workspaces.SingleAsync(Token);
            var stamp = WriteStamp.Advance(workspace, TimeProvider.System);
            using var protector = db.ProtectRows(workspace, firstWrite: stamp.Revision == 1);
            new ClassWrites(db, TimeProvider.System).Create(workspace.Id, protector, stamp, Guid.NewGuid(), 0, null,
                "synthetic payload", "class", null, []);
            await db.SaveChangesAsync(Token);
        }
        await VerifyAsync(teacher, await RequestCodeAsync(teacher, Email, "link"));
        Assert.Equal(before.OrderBy(d => d.Id), (await ListAsync(teacher)).OrderBy(d => d.Id));
        var another = await RequestCodeAsync(peer, "other@example.invalid", "link");
        await VerifyAsync(peer, another, HttpStatusCode.Conflict);
        using var browser = _app.Client();
        await VerifyAsync(browser, await RequestCodeAsync(browser));
        Assert.Equal(3, (await ListAsync(browser)).Length);
        await using var check = _app.Factory.Services.CreateAsyncScope();
        var stored = check.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var owner = await stored.Workspaces.SingleAsync(Token);
        Assert.Equal(id, owner.Id);
        using var keys = stored.ProtectRows(owner);
        var row = await stored.Classes.SingleAsync(Token);
        Assert.Equal("synthetic payload", keys.ForClass(row.RowId).Read("name", row.NameCipher!));
    }

    [Fact]
    public async Task AddressCollisionOnlyDisclosedAfterVerificationDoesNotMergeOrSwitchAsync()
    {
        using var owner = _app.Client();
        await VerifyAsync(owner, await RequestCodeAsync(owner));
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        var before = Assert.Single(await ListAsync(teacher));
        var challenge = await RequestCodeAsync(teacher, Email, "link");
        await VerifyAsync(teacher, WrongCode(challenge), HttpStatusCode.NotFound);
        using var response = await EmailPostAsync(teacher, EmailVerify, challenge);
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var conflict = await response.Content.ReadFromJsonAsync<JsonElement>(Token);
        Assert.Equal("email_in_use", conflict.GetProperty("error").GetString());
        Assert.Equal("sign_in_separately", conflict.GetProperty("action").GetString());
        await VerifyAsync(teacher, challenge, HttpStatusCode.NotFound);
        Assert.Equal(before, Assert.Single(await ListAsync(teacher)));
        Assert.Single(await ListAsync(owner));
    }

    [Fact]
    public async Task ChallengeCannotMoveBetweenBrowsersOrBecomeSignInAfterRevocationAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var teacher = _app.Client(await _app.IssueAsync(workspace));
        using var peer = _app.Client(await _app.IssueAsync(workspace));
        using var other = _app.Client();
        var challenge = await RequestCodeAsync(teacher, Email, "link");
        await VerifyAsync(other, challenge, HttpStatusCode.NotFound);
        await VerifyAsync(peer, challenge, HttpStatusCode.NotFound);
        var teacherId = Assert.Single(await ListAsync(teacher), d => d.IsCurrent).Id;
        peer.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(peer));
        using var revoke = await peer.DeleteAsync($"{Devices}/{teacherId}", Token);
        Assert.Equal(HttpStatusCode.NoContent, revoke.StatusCode);
        await VerifyAsync(teacher, challenge, HttpStatusCode.NotFound);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Null((await db.Workspaces.SingleAsync(Token)).EmailHash);
    }

    [Fact]
    public async Task OnlyOneConcurrentRedemptionOfAnEmailChallengeCanSucceedAsync()
    {
        var jar = new CookieContainer();
        using var client = _app.Client(jar: jar);
        var challenge = await RequestCodeAsync(client);
        var copy = new CookieContainer();
        copy.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var tab = _app.Client(jar: copy);
        var results = await Task.WhenAll(SubmitAsync(client, challenge), SubmitAsync(tab, challenge));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.NotFound], results.Order());
        var winner = results[0] == HttpStatusCode.NoContent ? client : tab;
        Assert.Single(await ListAsync(winner));
    }

    [Fact]
    public async Task IndependentConcurrentFirstSignInsOpenTheSameWorkspaceAsync()
    {
        using var first = _app.Client();
        using var second = _app.Client();
        var a = await RequestCodeAsync(first);
        var b = await RequestCodeAsync(second);
        await Task.WhenAll(VerifyAsync(first, a), VerifyAsync(second, b));
        var firstId = Assert.Single(await ListAsync(first), d => d.IsCurrent).Id;
        Assert.Equal(firstId, Assert.Single(await ListAsync(second), d => !d.IsCurrent).Id);
    }

    [Fact]
    public async Task ConcurrentLinksOfOneAddressChooseExactlyOneWorkspaceAsync()
    {
        using var first = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var second = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        var a = await RequestCodeAsync(first, Email, "link");
        var b = await RequestCodeAsync(second, Email, "link");
        var results = await Task.WhenAll(SubmitAsync(first, a), SubmitAsync(second, b));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.Conflict], results.Order());
        using var browser = _app.Client();
        await VerifyAsync(browser, await RequestCodeAsync(browser));
        Assert.Equal(2, (await ListAsync(results[0] == HttpStatusCode.NoContent ? first : second)).Length);
        Assert.Single(await ListAsync(results[0] == HttpStatusCode.Conflict ? first : second));
    }

    [Theory]
    [InlineData(4, HttpStatusCode.NoContent)]
    [InlineData(5, HttpStatusCode.NotFound)]
    public async Task FiveGuessesAreEnforcedPerChallengeAsync(int mistakes, HttpStatusCode expected)
    {
        using var client = _app.Client();
        var challenge = await RequestCodeAsync(client);
        var guesses = Enumerable.Range(0, mistakes).Select(_ => VerifyAsync(client, WrongCode(challenge), HttpStatusCode.NotFound));
        await Task.WhenAll(guesses);
        await VerifyAsync(client, challenge, expected);
        _app.AssertNotLogged(challenge.Code, WrongCode(challenge).Code);
    }

    [Fact]
    public async Task OverlappingResendCannotSupersedeTheFirstDeliveryAsync()
    {
        using var browser = _app.Client();
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _app.Factory.Mail.BeforeResponse = cancellationToken =>
        {
            started.SetResult();
            return release.Task.WaitAsync(cancellationToken);
        };
        var first = RequestCodeAsync(browser);
        Assert.Same(started.Task, await Task.WhenAny(started.Task, first));
        _app.Factory.Mail.BeforeResponse = null;
        HttpStatusCode status;
        try
        {
            using var overlap = await EmailPostAsync(browser, EmailRequest, new { email = Email, purpose = "sign-in" });
            status = overlap.StatusCode;
        }
        finally
        {
            release.SetResult();
        }
        var challenge = await first;
        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Single(_app.Factory.Mail.Messages);
        await VerifyAsync(browser, challenge);
    }

    [Fact]
    public async Task FailedResendPreservesThePreviouslyDeliveredCodeAsync()
    {
        using var browser = _app.Client();
        var previous = await RequestCodeAsync(browser);
        _app.Factory.Mail.Status = HttpStatusCode.ServiceUnavailable;
        using var failed = await EmailPostAsync(browser, EmailRequest, new { email = Email, purpose = "sign-in" });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, failed.StatusCode);
        await VerifyAsync(browser, previous);
    }

    [Theory]
    [InlineData("Brevo:ApiKey")]
    [InlineData("Brevo:SenderEmail")]
    public async Task MissingBrevoSettingSkipsTransportAndLeavesNoUsableCodeAsync(string setting)
    {
        await using var factory = _app.Factory.WithWebHostBuilder(builder => builder.UseSetting(setting, ""));
        using var browser = factory.CreateDefaultClient(ApiOrigin, new CookieContainerHandler());
        browser.DefaultRequestHeaders.Add("Origin", WebOrigin);
        using var response = await EmailPostAsync(browser, EmailRequest, new { email = Email, purpose = "sign-in" });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Empty(_app.Factory.Mail.Messages);
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.False(await db.EmailChallenges.AnyAsync(c => c.CodeHash != null || c.AttemptsLeft > 0, Token));
    }

    [Fact]
    public async Task ResendInvalidatesOnlyThePreviousCodeFromThatBrowserAsync()
    {
        using var first = _app.Client();
        using var second = _app.Client();
        var original = await RequestCodeAsync(first);
        var independent = await RequestCodeAsync(second);
        var replacement = await RequestCodeAsync(first);
        await VerifyAsync(first, original, HttpStatusCode.NotFound);
        await VerifyAsync(first, replacement);
        await VerifyAsync(second, independent);
        Assert.Equal(2, (await ListAsync(second)).Length);
    }

    [Theory]
    [InlineData(20)]
    [InlineData(2)]
    public async Task FullWorkspaceConsumesVerifiedCodeWithoutReplacingExistingSessionsAsync(int limit)
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var teacher = _app.Client(await _app.IssueAsync(workspace));
        await VerifyAsync(teacher, await RequestCodeAsync(teacher, Email, "link"));
        for (var i = 1; i < limit; i++)
        {
            Assert.NotNull(await _app.IssueAsync(workspace));
        }
        await using var factory = limit == 2 ? _app.TwoDeviceFactory() : null;
        using var browser = _app.Client(factory: factory);
        var challenge = await RequestCodeAsync(browser);
        using var denied = await EmailPostAsync(browser, EmailVerify, challenge);
        await AssertDeviceLimitAsync(denied, limit);
        Assert.Equal(limit, (await ListAsync(teacher)).Length);
        teacher.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(teacher));
        using var logout = await teacher.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        await VerifyAsync(browser, challenge, HttpStatusCode.NotFound);
        await VerifyAsync(browser, await RequestCodeAsync(browser));
    }

    [Fact]
    public async Task RefusedSecondBrowserSignInConsumesCodeWithoutCreatingAnOrphanWorkspaceAsync()
    {
        var jar = new CookieContainer();
        using var first = _app.Client(jar: jar);
        var a = await RequestCodeAsync(first);
        var snapshot = new CookieContainer();
        snapshot.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var second = _app.Client(jar: snapshot);
        var b = await RequestCodeAsync(second, "another@example.invalid");
        await VerifyAsync(first, a);
        await VerifyAsync(second, b, HttpStatusCode.Conflict);
        await VerifyAsync(second, b, HttpStatusCode.NotFound);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(1, await db.Workspaces.CountAsync(Token));
        Assert.Equal(1, await db.DeviceSessions.CountAsync(Token));
    }

    [Fact]
    public async Task EmailCodeExpiresAtTenMinutesAsync()
    {
        using var client = _app.Client();
        var challenge = await RequestCodeAsync(client);
        _app.Clock.Now = _app.Clock.Now.AddMinutes(10);
        await VerifyAsync(client, challenge, HttpStatusCode.NotFound);
        await VerifyAsync(client, await RequestCodeAsync(client));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task FailedFirstEmailSignInRollsBackWorkspaceAndCodeConsumptionAsync(bool failCommit)
    {
        using var client = _app.Client();
        var challenge = await RequestCodeAsync(client);
        _app.FailNextSignIn(failCommit);
        await VerifyAsync(client, challenge, HttpStatusCode.InternalServerError);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.False(await db.Workspaces.AnyAsync(Token));
        await VerifyAsync(client, challenge);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task FailedDeliveryNeverActivatesCodeOrExposesProviderErrorsAsync(bool transportFailure)
    {
        using var client = _app.Client();
        _app.Factory.Mail.Status = HttpStatusCode.BadRequest;
        _app.Factory.Mail.ThrowOnSend = transportFailure;
        using var response = await EmailPostAsync(client, EmailRequest, new { email = Email, purpose = "sign-in" });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Empty(await response.Content.ReadAsStringAsync(Token));
        var message = Assert.Single(_app.Factory.Mail.Messages);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var pending = await db.EmailChallenges.SingleAsync(Token);
        await VerifyAsync(client, new EmailCode(pending.Id, message.Code), HttpStatusCode.NotFound);
        Assert.False(await db.Workspaces.AnyAsync(Token));
        _app.AssertNotLogged(Email, message.Code, BrevoTransport.Key, BrevoTransport.ProviderError);
    }

    [Fact]
    public async Task DeliveryBudgetAppliesByAddressAndSourceBeforeSendingAsync()
    {
        using var client = _app.Client();
        for (var i = 0; i < 3; i++)
        {
            await RequestCodeAsync(client);
            _app.Clock.Now = _app.Clock.Now.AddSeconds(10.25);
        }
        using var another = _app.Client();
        using var blocked = await EmailPostAsync(another, EmailRequest, new { email = Email.ToUpperInvariant(), purpose = "sign-in" });
        Assert.Equal(HttpStatusCode.TooManyRequests, blocked.StatusCode);
        var error = await blocked.Content.ReadFromJsonAsync<JsonElement>(Token);
        Assert.Single(error.EnumerateObject());
        Assert.Equal("emailDeliveryLimited", error.GetProperty("code").GetString());
        Assert.Equal(TimeSpan.FromSeconds(570), blocked.Headers.RetryAfter?.Delta);
        Assert.Contains("Retry-After", blocked.Headers.GetValues("Access-Control-Expose-Headers"));
        await RequestCodeAsync(another, "another@example.invalid");
        using var limited = await EmailPostAsync(client, EmailRequest, new { email = "third@example.invalid", purpose = "sign-in" });
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.Empty(await limited.Content.ReadAsStringAsync(Token));
        Assert.InRange(limited.Headers.RetryAfter?.Delta?.TotalSeconds ?? 0, 1, 120);
        Assert.Equal(4, _app.Factory.Mail.Messages.Count);
    }

    [Fact]
    public async Task EmailRequiresCsrfValidRecipientAndMatchingIntentAsync()
    {
        using var anonymous = _app.Client();
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        var input = new { email = Email, purpose = "sign-in" };
        using var missing = await anonymous.PostAsJsonAsync(EmailRequest, input, Token);
        Assert.Equal(HttpStatusCode.Forbidden, missing.StatusCode);
        using var invalid = await EmailPostAsync(anonymous, EmailRequest, new { email = "name <a@example.invalid>", purpose = "sign-in" });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        using var wrong = await EmailPostAsync(teacher, EmailRequest, input);
        Assert.Equal(HttpStatusCode.Conflict, wrong.StatusCode);
        using var link = await EmailPostAsync(anonymous, EmailRequest, new { email = Email, purpose = "link" });
        Assert.Equal(HttpStatusCode.Unauthorized, link.StatusCode);
        Assert.Empty(_app.Factory.Mail.Messages);
        var challenge = await RequestCodeAsync(anonymous);
        using var denied = await anonymous.PostAsJsonAsync(EmailVerify, challenge, Token);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        await VerifyAsync(anonymous, challenge);
    }

    private async Task<EmailCode> RequestCodeAsync(HttpClient client, string email = Email, string purpose = "sign-in")
    {
        using var response = await EmailPostAsync(client, EmailRequest, new { email, purpose });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>(Token);
        Assert.Equal(2, result.EnumerateObject().Count());
        Assert.Equal(_app.Clock.Now.AddMinutes(10), result.GetProperty("expiresUtc").GetDateTimeOffset());
        var message = _app.Factory.Mail.Messages.Last();
        Assert.Equal(email.ToLowerInvariant(), message.Address);
        return new EmailCode(result.GetProperty("id").GetGuid(), message.Code);
    }

    private static EmailCode WrongCode(EmailCode challenge) => challenge with { Code = challenge.Code == "000000" ? "000001" : "000000" };

    private static async Task VerifyAsync(HttpClient client, EmailCode challenge, HttpStatusCode expected = HttpStatusCode.NoContent) =>
        Assert.Equal(expected, await SubmitAsync(client, challenge));

    private static async Task<HttpStatusCode> SubmitAsync(HttpClient client, EmailCode challenge)
    {
        using var response = await EmailPostAsync(client, EmailVerify, challenge);
        return response.StatusCode;
    }

    private static async Task<HttpResponseMessage> EmailPostAsync(HttpClient client, string path, object input)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(input) };
        request.Headers.Add(CsrfHeader, await CsrfAsync(client));
        return await client.SendAsync(request, Token);
    }

    private sealed record EmailCode(Guid Id, string Code);
}
