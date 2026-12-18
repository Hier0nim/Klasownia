using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using Klasownia.Api.Auth;
using Klasownia.Api.Tests.Support;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc.Testing.Handlers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.PairingRequests;
using static Klasownia.Api.Tests.Support.SaveData;
using static Klasownia.Api.Tests.Support.SyncRequests;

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
        var request = await StartAsync(teacher);
        Assert.True(request.Code.Length == 6 && request.Code.All(char.IsAsciiDigit));
        Assert.Equal(_app.Clock.Now.AddMinutes(2), request.ExpiresAt);
        Assert.True(request.CreatesWorkspace);
        await PostAsync(teacher, "join", new { request.Code }, HttpStatusCode.NotFound);
        await PostAsync(teacher, "pending", new { request.InvitationId }, HttpStatusCode.Accepted);
        var review = await JoinAsync(requester, request);
        var pending = await PendingAsync(teacher, review);
        Assert.Null(pending.DeviceName);
        Assert.Equal(request.ExpiresAt, pending.ExpiresAt);
        var cookie = jar.GetCookies(ApiOrigin)[PairingCookie]!;
        Assert.True(cookie.Secure && cookie.HttpOnly);
        await PostAsync(stranger, "join", new { request.InvitationId }, HttpStatusCode.NotFound);
        await PostAsync(stranger, "pending", new { request.InvitationId }, HttpStatusCode.NotFound);
        await PostAsync(teacher, "approve", new { request.InvitationId, requestId = Guid.NewGuid() }, HttpStatusCode.NotFound);
        await PostAsync(requester, "complete", new { review.RequestId }, HttpStatusCode.Accepted);
        await PostAsync(stranger, "approve", review.Body, HttpStatusCode.NotFound);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.False(await db.Workspaces.AnyAsync(Token));
        var stored = await db.Pairings.AsNoTracking().SingleAsync(Token);
        Assert.Equal(32, stored.CodeHash.Length);
        Assert.Equal(32, stored.RequesterHash!.Length);
        Assert.False(SHA256.HashData(Encoding.ASCII.GetBytes(request.Code)).SequenceEqual(stored.CodeHash));

        await PostAsync(teacher, "approve", review.Body);
        await PostAsync(stranger, "complete", new { review.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(requester, "complete", new { review.RequestId });
        var devices = await ListAsync(teacher);
        Assert.Equal(2, devices.Length);
        var requesterId = Assert.Single(devices, d => !d.IsCurrent).Id;
        Assert.Equal(requesterId, Assert.Single(await ListAsync(requester), d => d.IsCurrent).Id);
        Assert.False(await db.Classes.AnyAsync(Token));
        Assert.False(await db.Pairings.AnyAsync(Token));
        _app.AssertNotLogged(request.Code, cookie.Value, review.ComparisonCode);

        requester.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(requester));
        var teacherId = Assert.Single(devices, d => d.IsCurrent).Id;
        var head = await SyncJsonAsync(teacher.GetAsync(SyncPath, Token));
        Assert.True(head.GetProperty("canInitialUpload").GetBoolean());
        Assert.False(head.GetProperty("emailLinked").GetBoolean());
        var peerHead = await SyncJsonAsync(requester.GetAsync(SyncPath, Token));
        Assert.False(peerHead.GetProperty("canInitialUpload").GetBoolean());
        var workspaceId = head.GetProperty("workspaceId").GetGuid();
        foreach (var path in new[] { Upload, Restore })
        {
            var error = await SyncJsonAsync(requester.PostAsJsonAsync(Transfer(path, requesterId), TeachingData(workspaceId), Token),
                HttpStatusCode.Conflict);
            Assert.Equal("initialUploadForbidden", error.GetProperty("code").GetString());
        }
        using var rename = await requester.PostAsJsonAsync($"{Devices}/{teacherId}/name", new { name = "peer" }, Token);
        Assert.Equal(HttpStatusCode.Conflict, rename.StatusCode);
        using var ownName = await requester.PostAsJsonAsync($"{Devices}/{requesterId}/name", new { name = "mine" }, Token);
        Assert.Equal(HttpStatusCode.NoContent, ownName.StatusCode);
        using var blocked = await requester.DeleteAsync($"{Devices}/{teacherId}", Token);
        Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
        using var recovery = await requester.PostAsync("/api/auth/recovery/generate", null, Token);
        Assert.Equal(HttpStatusCode.Conflict, recovery.StatusCode);
        using var link = await requester.PostAsJsonAsync("/api/auth/email/request",
            new { email = "peer@example.invalid", purpose = "link" }, Token);
        Assert.Equal(HttpStatusCode.Conflict, link.StatusCode);
        teacher.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(teacher));
        await InitializeTeachingAsync(teacher, workspaceId);
        using var renamed = await requester.PostAsJsonAsync($"{Devices}/{teacherId}/name", new { name = "peer" }, Token);
        Assert.Equal(HttpStatusCode.NoContent, renamed.StatusCode);
        using var revoked = await requester.DeleteAsync($"{Devices}/{teacherId}", Token);
        Assert.Equal(HttpStatusCode.NoContent, revoked.StatusCode);
        using var denied = await teacher.GetAsync(Devices, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ApprovalProtectsTheRequestersNameUntilAndAfterCompletionAsync(bool firstPair)
    {
        using var teacher = firstPair ? _app.Client() : _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var requester = _app.Client();
        var invitation = await StartAsync(teacher);
        var name = new string('a', 46) + "\U0001F4BB";
        await PostAsync(requester, "join", new { invitation.Code, deviceName = name + "x" }, HttpStatusCode.BadRequest);
        await PostAsync(requester, "join", new { invitation.Code, deviceName = "lab\n" }, HttpStatusCode.BadRequest);
        var review = await JoinAsync(requester, invitation, $"  {name}  ", qr: true);
        Assert.Equal(name, (await PendingAsync(teacher, review)).DeviceName);
        await PostAsync(teacher, "approve", review.Body);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var keys = scope.ServiceProvider.GetRequiredService<IDataProtectionProvider>();
        var pending = (await db.Pairings.AsNoTracking().SingleAsync(Token)).ProtectedName;
        Assert.NotNull(pending);
        Assert.Equal(name, DeviceName.ForPairing(keys, review.RequestId).Unprotect(pending));
        Assert.ThrowsAny<CryptographicException>(() => DeviceName.ForPairing(keys, Guid.NewGuid()).Unprotect(pending));
        Assert.Null(Assert.Single(await ListAsync(teacher)).Name);

        await PostAsync(requester, "complete", new { review.RequestId });
        var peer = Assert.Single(await ListAsync(teacher), d => !d.IsCurrent);
        Assert.Equal(name, peer.Name);
        Assert.Equal(name, Assert.Single(await ListAsync(requester), d => d.IsCurrent).Name);
        var session = await db.DeviceSessions.SingleAsync(d => d.Id == peer.Id, Token);
        var stored = session.ProtectedName;
        Assert.NotNull(stored);
        Assert.Equal(name, DeviceName.ForSession(keys, session.WorkspaceId, session.Id).Unprotect(stored));
        Assert.NotEqual(pending, stored);
        Assert.ThrowsAny<CryptographicException>(() =>
            DeviceName.ForSession(keys, session.WorkspaceId, Guid.NewGuid()).Unprotect(stored));
        _app.AssertNotLogged(name);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task EitherBrowserCanCancelAPendingRequestButNoOneCanReplaceItAsync(bool originCancels)
    {
        using var origin = _app.Client();
        using var requester = _app.Client();
        using var other = _app.Client();
        var review = await RequestAsync(origin, requester);
        var originBody = new { review.InvitationId };
        var requesterBody = new { review.RequestId };
        await PostAsync(other, "cancel", originBody, HttpStatusCode.NotFound);
        await PostAsync(other, "cancel", requesterBody, HttpStatusCode.NotFound);
        await PostAsync(originCancels ? origin : requester, "cancel", originCancels ? originBody : requesterBody);
        await PostAsync(other, "join", originBody, HttpStatusCode.NotFound);
        await PostAsync(origin, "pending", originBody, HttpStatusCode.NotFound);
        await PostAsync(origin, "approve", review.Body, HttpStatusCode.NotFound);
        await PostAsync(requester, "complete", requesterBody, HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(true, false)]
    [InlineData(false, false)]
    public async Task ApprovalCanBeCancelledUntilCompletionAsync(bool originCancels, bool signedIn)
    {
        using var origin = signedIn ? _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync())) : _app.Client();
        using var requester = _app.Client();
        var review = await RequestAsync(origin, requester);
        await PostAsync(origin, "approve", review.Body);
        await PostAsync(originCancels ? origin : requester, "cancel",
            originCancels ? new { review.InvitationId } : new { review.RequestId });
        await PostAsync(requester, "complete", new { review.RequestId }, HttpStatusCode.NotFound);
        Assert.Single(await ListAsync(origin));
    }

    [Fact]
    public async Task CancellationAndCompletionAreMutuallyExclusiveAsync()
    {
        using var origin = _app.Client();
        var jar = new CookieContainer();
        using var requester = _app.Client(jar: jar);
        var review = await RequestAsync(origin, requester);
        await PostAsync(origin, "approve", review.Body);
        var snapshot = new CookieContainer();
        snapshot.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var tab = _app.Client(jar: snapshot);
        var body = new { review.RequestId };
        var results = await Task.WhenAll(SendAsync(tab, "cancel", body), SendAsync(requester, "complete", body));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.NotFound], results.Order());
        Assert.Equal(results[0] == HttpStatusCode.NoContent ? 1 : 2, (await ListAsync(origin)).Length);
    }

    [Fact]
    public async Task CompletionRequiresBothRequesterCookiesAndSurvivesStaleCancellationAsync()
    {
        using var origin = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        var jar = new CookieContainer();
        using var requester = _app.Client(jar: jar);
        var review = await RequestAsync(origin, requester);
        await PostAsync(origin, "approve", review.Body);
        foreach (var name in new[] { PairingCookie, BrowserAccess.CsrfCookie })
        {
            var copy = new CookieContainer();
            copy.Add(ApiOrigin, jar.GetCookies(ApiOrigin)[name]!);
            using var other = _app.Client(jar: copy);
            await PostAsync(other, "complete", new { review.RequestId }, HttpStatusCode.NotFound);
        }
        await PostAsync(requester, "complete", new { review.RequestId });
        Assert.Null(jar.GetCookies(ApiOrigin)[PairingCookie]);
        await PostAsync(origin, "cancel", new { review.InvitationId }, HttpStatusCode.NotFound);
        await PostAsync(requester, "cancel", new { review.RequestId }, HttpStatusCode.NotFound);
        Assert.Equal(2, (await ListAsync(requester)).Length);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OriginCannotChangeSessionBetweenStartAndApprovalAsync(bool signedIn)
    {
        var workspace = await _app.CreateWorkspaceAsync();
        var jar = new CookieContainer();
        using var origin = _app.Client(signedIn ? await _app.IssueAsync(workspace) : null, jar);
        using var requester = _app.Client();
        var review = await RequestAsync(origin, requester);
        jar.SetCookies(ApiOrigin, (await _app.IssueAsync(workspace))!.ToString());
        await PostAsync(origin, "pending", new { review.InvitationId }, HttpStatusCode.NotFound);
        await PostAsync(origin, "approve", review.Body, HttpStatusCode.NotFound);
        await PostAsync(requester, "complete", new { review.RequestId }, HttpStatusCode.Accepted);
    }

    [Fact]
    public async Task JoinRequiresOneIdentifierAndAnActiveInvitationAsync()
    {
        using var origin = _app.Client();
        using var requester = _app.Client();
        var invitation = await StartAsync(origin);
        await PostAsync(requester, "join", new { invitation.InvitationId, invitation.Code }, HttpStatusCode.BadRequest);
        await PostAsync(requester, "join", new { }, HttpStatusCode.BadRequest);
        await PostAsync(requester, "join", new { code = "00000x" }, HttpStatusCode.BadRequest);
        await PostAsync(origin, "cancel", new { invitation.InvitationId });
        await PostAsync(requester, "join", new { invitation.Code }, HttpStatusCode.NotFound);
        await PostAsync(requester, "join", new { invitation.InvitationId }, HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task CompetingFirstApprovalsFromOneBrowserCreateOnlyOneWorkspaceAsync()
    {
        using var first = _app.Client();
        using var second = _app.Client();
        var jar = new CookieContainer();
        using var teacher = _app.Client(jar: jar);
        var a = await RequestAsync(teacher, first);
        var b = await RequestAsync(teacher, second);

        // Both tabs send the original anonymous cookies before receiving either response.
        var snapshot = new CookieContainer();
        snapshot.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var tab = _app.Client(jar: snapshot);
        var responses = await Task.WhenAll(SendAsync(teacher, "approve", a.Body),
            SendAsync(tab, "approve", b.Body));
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
        var incoming = await RequestAsync(teacher, browser);
        await PostAsync(teacher, "approve", incoming.Body);
        var outgoing = await RequestAsync(browser, other);
        var snapshot = new CookieContainer();
        snapshot.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var tab = _app.Client(jar: snapshot);

        var responses = await Task.WhenAll(SendAsync(browser, "complete", new { incoming.RequestId }),
            SendAsync(tab, "approve", outgoing.Body));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.Conflict], responses.Order());
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(2, await db.DeviceSessions.CountAsync(Token));
        Assert.Equal(responses[0] == HttpStatusCode.NoContent ? 1 : 2, await db.Workspaces.CountAsync(Token));
    }

    [Fact]
    public async Task OnlyTheLastPublisherLogoutRevokesWaitingSatellitesAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var origin = _app.Client(await _app.IssueAsync(workspace));
        using var publisher = await _app.SyncClientAsync(workspace);
        using var satellite = _app.Client();
        var review = await RequestAsync(origin, satellite);
        await PostAsync(origin, "approve", review.Body);
        await PostAsync(satellite, "complete", new { review.RequestId });

        origin.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(origin));
        using var first = await origin.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, first.StatusCode);
        Assert.Equal(2, (await ListAsync(satellite)).Length);
        var head = await SyncJsonAsync(satellite.GetAsync(SyncPath, Token));
        Assert.False(head.GetProperty("canInitialUpload").GetBoolean());

        using var last = await publisher.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, last.StatusCode);
        using var denied = await satellite.GetAsync(SyncPath, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.False(await db.DeviceSessions.AnyAsync(Token));
        Assert.Equal(workspace, (await db.Workspaces.SingleAsync(Token)).Id);
    }

    [Fact]
    public async Task ConcurrentLogoutAndCompletionCannotStrandASatelliteAsync()
    {
        using var origin = _app.Client();
        using var satellite = _app.Client();
        var review = await RequestAsync(origin, satellite);
        await PostAsync(origin, "approve", review.Body);
        origin.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(origin));
        var completion = SendAsync(satellite, "complete", new { review.RequestId });
        using var logout = await origin.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        Assert.Contains(await completion, new[] { HttpStatusCode.NoContent, HttpStatusCode.NotFound });
        using var denied = await satellite.GetAsync(SyncPath, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
    }

    [Fact]
    public async Task LogoutAllowsImmediatePairingInTheSameBrowserAsync()
    {
        using var first = _app.Client();
        using var browser = _app.Client();
        var review = await RequestAsync(browser, first);
        await PostAsync(browser, "approve", review.Body);
        await PostAsync(first, "complete", new { review.RequestId });
        var head = await SyncJsonAsync(browser.GetAsync(SyncPath, Token));
        browser.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(browser));
        await InitializeTeachingAsync(browser, head.GetProperty("workspaceId").GetGuid());
        browser.DefaultRequestHeaders.Remove(CsrfHeader);
        using var logout = new HttpRequestMessage(HttpMethod.Post, Logout);
        logout.Headers.Add(CsrfHeader, await CsrfAsync(browser));
        using var response = await browser.SendAsync(logout, Token);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        var next = await RequestAsync(first, browser);
        await PostAsync(first, "approve", next.Body);
        await PostAsync(browser, "complete", new { next.RequestId });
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
        var review = await RequestAsync(teacher, requester);
        var approval = review.Body;
        if (completion)
        {
            await PostAsync(teacher, "approve", approval);
        }
        _app.FailNextSignIn(failCommit);
        await PostAsync(completion ? requester : teacher, completion ? "complete" : "approve",
            completion ? new { review.RequestId } : approval, HttpStatusCode.InternalServerError);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(completion ? 1 : 0, await db.Workspaces.CountAsync(Token));
        Assert.Equal(completion ? 1 : 0, await db.DeviceSessions.CountAsync(Token));
        Assert.Equal(completion, (await db.Pairings.SingleAsync(Token)).ApprovedById.HasValue);
        if (!completion)
        {
            await PostAsync(teacher, "approve", approval);
        }
        await PostAsync(requester, "complete", new { review.RequestId });
        Assert.Equal(2, (await ListAsync(requester)).Length);
    }

    [Fact]
    public async Task ExistingTeacherPairsOnceEvenWithCompetingApprovalsAndCompletionReplayAsync()
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        var jar = new CookieContainer();
        using var requester = _app.Client(jar: jar);
        var request = await StartAsync(teacher);
        var review = await JoinAsync(requester, request);
        Assert.False(request.CreatesWorkspace);
        var approval = review.Body;
        var approvals = await Task.WhenAll(SendAsync(teacher, "approve", approval), SendAsync(teacher, "approve", approval));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.NotFound], approvals.Order());

        var replay = new CookieContainer();
        replay.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var copy = _app.Client(jar: replay);
        var completion = new { review.RequestId };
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
        var stale = await RequestAsync(teacher, requester);
        var original = new CookieContainer();
        original.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var replay = _app.Client(jar: original);
        await PostAsync(replay, "complete", new { stale.RequestId }, HttpStatusCode.Accepted);
        var current = await RequestAsync(teacher, requester);
        await PostAsync(replay, "complete", new { stale.RequestId }, HttpStatusCode.NotFound);
        using var denied = await requester.PostAsJsonAsync(PairingPath + "complete", new { current.RequestId }, Token);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        for (var poll = 0; poll < 6; poll++)
        {
            await PostAsync(requester, "complete", new { current.RequestId }, HttpStatusCode.Accepted);
        }
        await PostAsync(teacher, "approve", current.Body);
        await PostAsync(requester, "complete", new { stale.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(requester, "complete", new { current.RequestId });
    }

    [Fact]
    public async Task RevokingApproverCancelsOutstandingApprovalAsync()
    {
        using var teacher = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var requester = _app.Client();
        var review = await RequestAsync(teacher, requester);
        await PostAsync(teacher, "approve", review.Body);
        teacher.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(teacher));
        using var logout = await teacher.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        await PostAsync(requester, "complete", new { review.RequestId }, HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task SignedInBrowserCannotJoinOrSwitchWorkspacesDuringPairingAsync()
    {
        var jar = new CookieContainer();
        using var requester = _app.Client(jar: jar);
        using var teacher = _app.Client();
        var review = await RequestAsync(teacher, requester);
        await PostAsync(teacher, "approve", review.Body);
        var other = await _app.IssueAsync(await _app.CreateWorkspaceAsync());
        jar.SetCookies(ApiOrigin, other!.ToString());
        var original = Assert.Single(await ListAsync(requester));
        await PostAsync(requester, "join", new { review.InvitationId }, HttpStatusCode.Conflict);
        await PostAsync(requester, "complete", new { review.RequestId }, HttpStatusCode.Conflict);
        Assert.Equal(original, Assert.Single(await ListAsync(requester)));
        Assert.Single(await ListAsync(teacher));
    }

    [Fact]
    public async Task FillingLastSlotAfterApprovalBlocksCompletionAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var teacher = _app.Client(await _app.IssueAsync(workspace));
        using var requester = _app.Client();
        var review = await RequestAsync(teacher, requester);
        await PostAsync(teacher, "approve", review.Body);
        for (var i = 1; i < 20; i++)
        {
            Assert.NotNull(await _app.IssueAsync(workspace));
        }
        await PostAsync(requester, "complete", new { review.RequestId }, HttpStatusCode.Conflict);
        Assert.Equal(20, (await ListAsync(teacher)).Length);
    }

    [Fact]
    public async Task JoiningAndApprovingStopAtTheTwoMinuteDeadlineAsync()
    {
        using var teacher = _app.Client();
        using var requester = _app.Client();
        var request = await StartAsync(teacher);
        var unused = await StartAsync(teacher);
        var review = await JoinAsync(requester, request);
        _app.Clock.Now = request.ExpiresAt;
        await PostAsync(requester, "join", new { unused.Code }, HttpStatusCode.NotFound);
        await PostAsync(teacher, "pending", new { request.InvitationId }, HttpStatusCode.NotFound);
        await PostAsync(teacher, "approve", review.Body, HttpStatusCode.NotFound);
        await PostAsync(requester, "complete", new { review.RequestId }, HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData(0, HttpStatusCode.NoContent)]
    [InlineData(14999, HttpStatusCode.NoContent)]
    [InlineData(15000, HttpStatusCode.NotFound)]
    public async Task TimelyApprovalAllowsOnlyOneCompletionDuringGraceAsync(int milliseconds, HttpStatusCode expected)
    {
        using var teacher = _app.Client();
        var jar = new CookieContainer();
        using var requester = _app.Client(jar: jar);
        var invitation = await StartAsync(teacher);
        _app.Clock.Now = invitation.ExpiresAt.AddSeconds(-1);
        using var join = await PairAsync(requester, "join", new { invitation.Code });
        Assert.Equal(HttpStatusCode.OK, join.StatusCode);
        Assert.Contains("max-age=16", join.Headers.GetValues("Set-Cookie").Single(), StringComparison.OrdinalIgnoreCase);
        var review = (await join.Content.ReadFromJsonAsync<Joined>(Token))!;
        Assert.Equal(invitation.ExpiresAt, review.ExpiresAt);
        var snapshot = new CookieContainer();
        snapshot.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var replay = _app.Client(jar: snapshot);
        var approval = new { invitation.InvitationId, review.RequestId };
        await PostAsync(teacher, "approve", approval);
        _app.Clock.Now = invitation.ExpiresAt.AddMilliseconds(milliseconds);
        await PostAsync(teacher, "approve", approval, HttpStatusCode.NotFound);
        await StartAsync(teacher); // Expired invitation cleanup must retain an approved request during grace.
        await PostAsync(requester, "complete", new { review.RequestId }, expected);
        await PostAsync(replay, "complete", new { review.RequestId }, HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData("start", HttpStatusCode.OK)]
    [InlineData("join", HttpStatusCode.NotFound)]
    [InlineData("approve", HttpStatusCode.NotFound)]
    [InlineData("cancel", HttpStatusCode.NotFound)]
    public async Task EachPairingActionRequiresCsrfAndLimitsAttemptsAcrossClientsAsync(string action, HttpStatusCode status)
    {
        using var client = _app.Client();
        object body = action switch
        {
            "approve" => new { invitationId = Guid.NewGuid(), requestId = Guid.NewGuid() },
            "cancel" => new { invitationId = Guid.NewGuid() },
            _ => new { code = "000001" },
        };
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
    public async Task RetryAfterCountsDownToTheSameBoundaryThatResetsPermitsAsync()
    {
        using var client = _app.Client();
        for (var i = 0; i < 5; i++)
        {
            await StartAsync(client);
        }
        _app.Clock.Now = _app.Clock.Now.AddMilliseconds(3700);
        using var blocked = await PairAsync(client, "start", null);
        Assert.Equal(HttpStatusCode.TooManyRequests, blocked.StatusCode);
        Assert.Equal(TimeSpan.FromSeconds(117), blocked.Headers.RetryAfter?.Delta);
        _app.Clock.Now = _app.Clock.Now.AddMilliseconds(116299);
        using var last = await PairAsync(client, "start", null);
        Assert.Equal(HttpStatusCode.TooManyRequests, last.StatusCode);
        Assert.Equal(TimeSpan.FromSeconds(1), last.Headers.RetryAfter?.Delta);
        _app.Clock.Now = _app.Clock.Now.AddMilliseconds(1);
        await StartAsync(client);
    }

    [Theory]
    [InlineData("pending")]
    [InlineData("complete")]
    public async Task Poll121IsRejectedWithoutBlockingNewRequestsAsync(string path)
    {
        using var client = _app.Client();
        using var origin = _app.Client();
        object body = path == "pending" ? new { (await StartAsync(client)).InvitationId }
            : new { (await RequestAsync(origin, client)).RequestId };
        using var denied = await client.PostAsJsonAsync(PairingPath + path, body, Token);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        client.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(client));
        for (var poll = 1; poll <= 121; poll++)
        {
            using var response = await client.PostAsJsonAsync(PairingPath + path, body, Token);
            Assert.Equal(poll <= 120 ? HttpStatusCode.Accepted : HttpStatusCode.TooManyRequests, response.StatusCode);
            var delay = response.Headers.RetryAfter?.Delta;
            Assert.NotNull(delay);
            if (poll <= 120)
            {
                Assert.Equal(TimeSpan.FromSeconds(5), delay);
            }
            else
            {
                Assert.InRange(delay.Value.TotalSeconds, 1, 120);
                Assert.Contains("Retry-After", response.Headers.GetValues("Access-Control-Expose-Headers"));
            }
        }
        client.DefaultRequestHeaders.Remove(CsrfHeader);
        await StartAsync(client);
    }

    [Theory]
    [InlineData("192.0.2.1", HttpStatusCode.NotFound)]
    [InlineData("192.0.2.2", HttpStatusCode.TooManyRequests)]
    public async Task OnlyKnownProxyCanPartitionJoinLimitsByForwardedClientAsync(string peer, HttpStatusCode expected)
    {
        await using var factory = _app.Factory.WithWebHostBuilder(builder => builder.UseSetting("KnownProxy", "192.0.2.1"));
        var handler = factory.Server.CreateHandler(context => context.Connection.RemoteIpAddress = IPAddress.Parse(peer));
        using var client = new HttpClient(new CookieContainerHandler { InnerHandler = handler }) { BaseAddress = ApiOrigin };
        client.DefaultRequestHeaders.Add("Origin", WebOrigin);
        client.DefaultRequestHeaders.Add("X-Forwarded-For", "198.51.100.1");
        var body = new { code = "000001" };
        for (var attempt = 0; attempt < 5; attempt++)
        {
            await PostAsync(client, "join", body, HttpStatusCode.NotFound);
        }
        await PostAsync(client, "join", body, HttpStatusCode.TooManyRequests);
        client.DefaultRequestHeaders.Remove("X-Forwarded-For");
        client.DefaultRequestHeaders.Add("X-Forwarded-For", "198.51.100.2");
        await PostAsync(client, "join", body, expected);
    }
}
