using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using Klasownia.Api.Tests.Support;
using Microsoft.AspNetCore.Mvc.Testing.Handlers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.PairingRequests;

namespace Klasownia.Api.Tests.Auth;

public sealed class PairingTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    private const string PairingCookie = "__Host-Klasownia-Pairing";

    [Fact]
    public async Task FirstPairCreatesAnEmptyWorkspaceOnlyAfterExplicitApprovalAsync()
    {
        var jar = new CookieContainer();
        using var requester = _app.Client(jar: jar);
        using var teacher = _app.Client();
        using var stranger = _app.Client();
        var request = await StartAsync(requester);
        Assert.True(request.Code.Length == 6 && request.Code.All(char.IsAsciiDigit));
        Assert.Equal(_app.Clock.Now.AddMinutes(2), request.ExpiresAt);
        var cookie = jar.GetCookies(ApiOrigin)[PairingCookie]!;
        Assert.True(cookie.Secure && cookie.HttpOnly);
        await PostAsync(requester, "review", new { request.Code }, HttpStatusCode.NotFound);
        var review = await ReviewAsync(teacher, request);
        Assert.True(review.CreatesWorkspace);
        await PostAsync(requester, "complete", new { review.Id }, HttpStatusCode.Accepted);
        await PostAsync(stranger, "approve", new { review.ReviewToken }, HttpStatusCode.NotFound);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.False(await db.Workspaces.AnyAsync(Token));
        var stored = await db.Pairings.AsNoTracking().SingleAsync(Token);
        Assert.Equal(32, stored.CodeHash.Length);
        Assert.Equal(32, stored.RequesterHash.Length);
        Assert.False(SHA256.HashData(Encoding.ASCII.GetBytes(request.Code)).SequenceEqual(stored.CodeHash));

        await PostAsync(teacher, "approve", new { review.ReviewToken });
        await PostAsync(stranger, "complete", new { review.Id }, HttpStatusCode.NotFound);
        await PostAsync(requester, "complete", new { review.Id });
        var devices = await ListAsync(teacher);
        Assert.Equal(2, devices.Length);
        var requesterId = Assert.Single(devices, d => !d.IsCurrent).Id;
        Assert.Equal(requesterId, Assert.Single(await ListAsync(requester), d => d.IsCurrent).Id);
        Assert.False(await db.Classes.AnyAsync(Token));
        Assert.False(await db.Pairings.AnyAsync(Token));
        _app.AssertNotLogged(request.Code, cookie.Value, review.ReviewToken);

        requester.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(requester));
        var teacherId = Assert.Single(devices, d => d.IsCurrent).Id;
        using var revoked = await requester.DeleteAsync($"{Devices}/{teacherId}", Token);
        Assert.Equal(HttpStatusCode.NoContent, revoked.StatusCode);
        using var denied = await teacher.GetAsync(Devices, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
    }

    [Fact]
    public async Task CompetingFirstApprovalsFromOneBrowserCreateOnlyOneWorkspaceAsync()
    {
        using var first = _app.Client();
        using var second = _app.Client();
        var jar = new CookieContainer();
        using var teacher = _app.Client(jar: jar);
        var a = await ReviewAsync(teacher, await StartAsync(first));
        var b = await ReviewAsync(teacher, await StartAsync(second));

        // Both tabs send the original anonymous cookies before receiving either response.
        var snapshot = new CookieContainer();
        snapshot.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var tab = _app.Client(jar: snapshot);
        var responses = await Task.WhenAll(SendAsync(teacher, "approve", new { a.ReviewToken }),
            SendAsync(tab, "approve", new { b.ReviewToken }));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.Conflict], responses.Order());
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(1, await db.Workspaces.CountAsync(Token));
        Assert.Equal(1, await db.DeviceSessions.CountAsync(Token));
        Assert.Equal(1, await db.Pairings.CountAsync(p => p.ApprovedById != null, Token));
    }

    [Fact]
    public async Task CompetingCompletionAndFirstApprovalIssueOnlyOneBrowserSessionAsync()
    {
        var jar = new CookieContainer();
        using var browser = _app.Client(jar: jar);
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var other = _app.Client();
        var incoming = await ReviewAsync(teacher, await StartAsync(browser));
        await PostAsync(teacher, "approve", new { incoming.ReviewToken });
        var outgoing = await ReviewAsync(browser, await StartAsync(other));
        var snapshot = new CookieContainer();
        snapshot.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var tab = _app.Client(jar: snapshot);

        var responses = await Task.WhenAll(SendAsync(browser, "complete", new { incoming.Id }),
            SendAsync(tab, "approve", new { outgoing.ReviewToken }));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.Conflict], responses.Order());
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(2, await db.DeviceSessions.CountAsync(Token));
        Assert.Equal(responses[0] == HttpStatusCode.NoContent ? 1 : 2, await db.Workspaces.CountAsync(Token));
    }

    [Fact]
    public async Task LogoutAllowsImmediatePairingInTheSameBrowserAsync()
    {
        using var first = _app.Client();
        using var browser = _app.Client();
        var review = await ReviewAsync(browser, await StartAsync(first));
        await PostAsync(browser, "approve", new { review.ReviewToken });
        await PostAsync(first, "complete", new { review.Id });
        using var logout = new HttpRequestMessage(HttpMethod.Post, Logout);
        logout.Headers.Add(CsrfHeader, await CsrfAsync(browser));
        using var response = await browser.SendAsync(logout, Token);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        var next = await ReviewAsync(first, await StartAsync(browser));
        await PostAsync(first, "approve", new { next.ReviewToken });
        await PostAsync(browser, "complete", new { next.Id });
        Assert.Equal(2, (await ListAsync(browser)).Length);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task FailedPairingSignInRollsBackAndCanBeRetriedAsync(bool completion, bool failCommit)
    {
        using var requester = _app.Client();
        using var teacher = _app.Client();
        var review = await ReviewAsync(teacher, await StartAsync(requester));
        var approval = new { review.ReviewToken };
        if (completion)
        {
            await PostAsync(teacher, "approve", approval);
        }
        _app.FailNextSignIn(failCommit);
        await PostAsync(completion ? requester : teacher, completion ? "complete" : "approve",
            completion ? new { review.Id } : approval, HttpStatusCode.InternalServerError);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(completion ? 1 : 0, await db.Workspaces.CountAsync(Token));
        Assert.Equal(completion ? 1 : 0, await db.DeviceSessions.CountAsync(Token));
        Assert.Equal(completion, (await db.Pairings.SingleAsync(Token)).ApprovedById.HasValue);
        if (!completion)
        {
            await PostAsync(teacher, "approve", approval);
        }
        await PostAsync(requester, "complete", new { review.Id });
        Assert.Equal(2, (await ListAsync(requester)).Length);
    }

    [Fact]
    public async Task ExistingTeacherPairsOnceEvenWithCompetingApprovalsAndCompletionReplayAsync()
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        var jar = new CookieContainer();
        using var requester = _app.Client(jar: jar);
        var request = await StartAsync(requester);
        var review = await ReviewAsync(teacher, request);
        Assert.False(review.CreatesWorkspace);
        var approval = new { review.ReviewToken };
        var approvals = await Task.WhenAll(SendAsync(teacher, "approve", approval), SendAsync(teacher, "approve", approval));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.NotFound], approvals.Order());

        var replay = new CookieContainer();
        replay.Add(ApiOrigin, jar.GetCookies(ApiOrigin)[PairingCookie]!);
        using var copy = _app.Client(jar: replay);
        var completion = new { request.Id };
        var completions = await Task.WhenAll(SendAsync(requester, "complete", completion), SendAsync(copy, "complete", completion));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.NotFound], completions.Order());
        var loser = completions[0] == HttpStatusCode.NoContent ? copy : requester;
        await PostAsync(loser, "complete", completion, HttpStatusCode.NotFound);
        Assert.Equal(2, (await ListAsync(teacher)).Length);
    }

    [Fact]
    public async Task StaleTabCannotCompleteAReplacementRequestEvenAfterRepeatedPollingAsync()
    {
        using var teacher = _app.Client();
        var jar = new CookieContainer();
        using var requester = _app.Client(jar: jar);
        var stale = await StartAsync(requester);
        var original = new CookieContainer();
        original.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var replay = _app.Client(jar: original);
        await PostAsync(replay, "complete", new { stale.Id }, HttpStatusCode.Accepted);
        var current = await StartAsync(requester);
        await PostAsync(replay, "complete", new { stale.Id }, HttpStatusCode.NotFound);
        var review = await ReviewAsync(teacher, current);
        using var denied = await requester.PostAsJsonAsync(PairingPath + "complete", new { current.Id }, Token);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        for (var poll = 0; poll < 6; poll++)
        {
            await PostAsync(requester, "complete", new { current.Id }, HttpStatusCode.Accepted);
        }
        await PostAsync(teacher, "approve", new { review.ReviewToken });
        await PostAsync(requester, "complete", new { stale.Id }, HttpStatusCode.NotFound);
        await PostAsync(requester, "complete", new { current.Id });
    }

    [Fact]
    public async Task RevokingApproverCancelsOutstandingApprovalAsync()
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var requester = _app.Client();
        var review = await ReviewAsync(teacher, await StartAsync(requester));
        await PostAsync(teacher, "approve", new { review.ReviewToken });
        teacher.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(teacher));
        using var logout = await teacher.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        await PostAsync(requester, "complete", new { review.Id }, HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task SignedInBrowserCannotStartOrSwitchWorkspacesDuringPairingAsync()
    {
        var jar = new CookieContainer();
        using var requester = _app.Client(jar: jar);
        using var teacher = _app.Client();
        var review = await ReviewAsync(teacher, await StartAsync(requester));
        await PostAsync(teacher, "approve", new { review.ReviewToken });
        var other = await _app.IssueAsync(await _app.CreateWorkspaceAsync());
        jar.SetCookies(ApiOrigin, other!.ToString());
        var original = Assert.Single(await ListAsync(requester));
        await PostAsync(requester, "start", null, HttpStatusCode.Conflict);
        await PostAsync(requester, "complete", new { review.Id }, HttpStatusCode.Conflict);
        Assert.Equal(original, Assert.Single(await ListAsync(requester)));
        Assert.Single(await ListAsync(teacher));
    }

    [Fact]
    public async Task FillingLastSlotAfterApprovalBlocksCompletionAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var teacher = _app.Client(await _app.IssueAsync(workspace));
        using var requester = _app.Client();
        var review = await ReviewAsync(teacher, await StartAsync(requester));
        await PostAsync(teacher, "approve", new { review.ReviewToken });
        for (var i = 1; i < 20; i++)
        {
            Assert.NotNull(await _app.IssueAsync(workspace));
        }
        await PostAsync(requester, "complete", new { review.Id }, HttpStatusCode.Conflict);
        Assert.Equal(20, (await ListAsync(teacher)).Length);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task TwoMinuteDeadlineAppliesEvenAfterReviewOrApprovalAsync(bool approve)
    {
        using var teacher = _app.Client();
        using var requester = _app.Client();
        var request = await StartAsync(requester);
        var review = await ReviewAsync(teacher, request);
        if (approve)
        {
            await PostAsync(teacher, "approve", new { review.ReviewToken });
        }
        _app.Clock.Now = request.ExpiresAt;
        await PostAsync(teacher, "review", new { request.Code }, HttpStatusCode.NotFound);
        await PostAsync(teacher, "approve", new { review.ReviewToken }, HttpStatusCode.NotFound);
        await PostAsync(requester, "complete", new { review.Id }, HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData("start", HttpStatusCode.OK)]
    [InlineData("review", HttpStatusCode.NotFound)]
    [InlineData("approve", HttpStatusCode.NotFound)]
    public async Task EachPairingActionRequiresCsrfAndLimitsAttemptsAcrossClientsAsync(string action, HttpStatusCode status)
    {
        using var client = _app.Client();
        var body = new { code = "000001", reviewToken = "synthetic" };
        using var denied = await client.PostAsJsonAsync(PairingPath + action, body, Token);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        for (var i = 0; i < 5; i++)
        {
            await PostAsync(client, action, body, status);
        }
        using var other = _app.Client();
        await PostAsync(other, action, body, HttpStatusCode.TooManyRequests);
    }

    [Fact]
    public async Task CompletionRejectsPoll121WithoutBlockingNewRequestsAsync()
    {
        using var client = _app.Client();
        var request = await StartAsync(client);
        client.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(client));
        for (var poll = 1; poll <= 121; poll++)
        {
            using var response = await client.PostAsJsonAsync(PairingPath + "complete", new { request.Id }, Token);
            Assert.Equal(poll <= 120 ? HttpStatusCode.Accepted : HttpStatusCode.TooManyRequests, response.StatusCode);
        }
        client.DefaultRequestHeaders.Remove(CsrfHeader);
        await StartAsync(client);
    }

    [Theory]
    [InlineData("192.0.2.1", HttpStatusCode.NotFound)]
    [InlineData("192.0.2.2", HttpStatusCode.TooManyRequests)]
    public async Task OnlyKnownProxyCanPartitionReviewLimitsByForwardedClientAsync(string peer, HttpStatusCode expected)
    {
        await using var factory = _app.Factory.WithWebHostBuilder(builder => builder.UseSetting("KnownProxy", "192.0.2.1"));
        var handler = factory.Server.CreateHandler(context => context.Connection.RemoteIpAddress = IPAddress.Parse(peer));
        using var client = new HttpClient(new CookieContainerHandler { InnerHandler = handler }) { BaseAddress = ApiOrigin };
        client.DefaultRequestHeaders.Add("Origin", WebOrigin);
        client.DefaultRequestHeaders.Add("X-Forwarded-For", "198.51.100.1");
        var body = new { code = "000001" };
        for (var attempt = 0; attempt < 5; attempt++)
        {
            await PostAsync(client, "review", body, HttpStatusCode.NotFound);
        }
        await PostAsync(client, "review", body, HttpStatusCode.TooManyRequests);
        client.DefaultRequestHeaders.Remove("X-Forwarded-For");
        client.DefaultRequestHeaders.Add("X-Forwarded-For", "198.51.100.2");
        await PostAsync(client, "review", body, expected);
    }
}
