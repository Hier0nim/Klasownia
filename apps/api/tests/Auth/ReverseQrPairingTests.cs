using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Klasownia.Api.Auth;
using Klasownia.Api.Tests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.PairingRequests;

namespace Klasownia.Api.Tests.Auth;

public sealed class ReverseQrPairingTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    private const string PairingCookie = "__Host-Klasownia-Pairing";

    [Fact]
    public async Task ReverseQrFirstPairWaitsForExplicitApprovalAndCreatesEmptyWorkspaceAsync()
    {
        using var origin = _app.Client();
        var jar = new CookieContainer();
        using var device = _app.Client(jar: jar);
        using var stranger = _app.Client();
        var name = new string('a', 46) + "\U0001F4BB";
        var request = await QrAsync(device, $"  {name}  ");
        Assert.Equal(_app.Clock.Now.AddMinutes(2), request.ExpiresAt);
        var cookie = jar.GetCookies(ApiOrigin)[PairingCookie]!;
        Assert.True(cookie.Secure && cookie.HttpOnly);
        Assert.Null(jar.GetCookies(ApiOrigin)["__Host-Klasownia"]);

        var invitation = await StartAsync(origin);
        Assert.True(invitation.CreatesWorkspace);
        async Task<bool> ReadyToCompareAsync()
        {
            using var response = await PairAsync(device, "complete", new { request.RequestId });
            Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
            var status = await response.Content.ReadFromJsonAsync<JsonElement>(Token);
            return status.GetProperty("readyToCompare").GetBoolean();
        }
        Assert.False(await ReadyToCompareAsync());
        await PostAsync(origin, "pending", new { invitation.InvitationId }, HttpStatusCode.Accepted);
        await PostAsync(origin, "approve", new { invitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(stranger, "scan", new { invitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(origin, "scan", new { invitation.InvitationId, requestId = Guid.NewGuid() }, HttpStatusCode.NotFound);

        var scanned = await ScanAsync(origin, invitation, request);
        Assert.Equal(name, scanned.DeviceName);
        Assert.Equal(request.ExpiresAt, scanned.ExpiresAt);
        var pending = await PendingAsync(origin, new Approval(invitation.InvitationId, request.RequestId,
            request.ComparisonCode));
        Assert.Equal(scanned, pending);
        Assert.True(await ReadyToCompareAsync());
        await using (var scope = _app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            Assert.False(await db.Workspaces.AnyAsync(Token));
            var stored = await db.Pairings.AsNoTracking().SingleAsync(Token);
            Assert.Equal(32, stored.CodeHash.Length);
            Assert.Equal(32, stored.RequesterHash!.Length);
            Assert.NotEqual(name, stored.ProtectedName);
            Assert.NotEqual(request.ComparisonCode, stored.ProtectedComparison);
            Assert.Null(stored.ApprovedById);
        }

        await PostAsync(stranger, "approve", new { invitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(origin, "approve", new { invitation.InvitationId, request.RequestId });
        await PostAsync(stranger, "complete", new { request.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(device, "complete", new { request.RequestId });
        Assert.Null(jar.GetCookies(ApiOrigin)[PairingCookie]);
        var devices = await ListAsync(origin);
        Assert.Equal(2, devices.Length);
        Assert.Equal(name, Assert.Single(devices, d => !d.IsCurrent).Name);
        Assert.Equal(name, Assert.Single(await ListAsync(device), d => d.IsCurrent).Name);
        await using (var scope = _app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            Assert.Single(await db.Workspaces.ToListAsync(Token));
            Assert.False(await db.Pairings.AnyAsync(Token));
        }
        _app.AssertNotLogged(request.ComparisonCode, cookie.Value);
    }

    [Fact]
    public async Task ScanRejectsSameBrowserAndAttachesARequestOnlyOnceAsync()
    {
        using var same = _app.Client();
        using var origin = _app.Client();
        using var other = _app.Client();
        var request = await QrAsync(same, "device");
        var ownInvitation = await StartAsync(same);
        await PostAsync(same, "scan", new { ownInvitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(same, "pending", new { ownInvitation.InvitationId }, HttpStatusCode.Accepted);

        var invitation = await StartAsync(origin);
        await PostAsync(other, "scan", new { invitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
        var scanned = await ScanAsync(origin, invitation, request);
        Assert.Equal("device", scanned.DeviceName);
        await PostAsync(origin, "scan", new { invitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
        var another = await StartAsync(other);
        await PostAsync(other, "scan", new { another.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(other, "pending", new { another.InvitationId }, HttpStatusCode.Accepted);
    }

    [Fact]
    public async Task CancelWorksBeforeAndAfterReverseQrScanAsync()
    {
        using var origin = _app.Client();
        using var first = _app.Client();
        using var second = _app.Client();
        using var third = _app.Client();
        using var fourth = _app.Client();

        var invitation = await StartAsync(origin);
        var request = await QrAsync(first, "first");
        await PostAsync(first, "cancel", new { request.RequestId });
        await PostAsync(origin, "scan", new { invitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(first, "complete", new { request.RequestId }, HttpStatusCode.NotFound);

        invitation = await StartAsync(origin);
        request = await QrAsync(second, "second");
        await PostAsync(origin, "cancel", new { invitation.InvitationId });
        await PostAsync(origin, "scan", new { invitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(second, "complete", new { request.RequestId }, HttpStatusCode.Accepted);
        await PostAsync(second, "cancel", new { request.RequestId });

        invitation = await StartAsync(origin);
        request = await QrAsync(third, "third");
        await ScanAsync(origin, invitation, request);
        await PostAsync(third, "cancel", new { request.RequestId });
        await PostAsync(origin, "pending", new { invitation.InvitationId }, HttpStatusCode.NotFound);
        await PostAsync(origin, "approve", new { invitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);

        invitation = await StartAsync(origin);
        request = await QrAsync(fourth, "fourth");
        await ScanAsync(origin, invitation, request);
        await PostAsync(origin, "approve", new { invitation.InvitationId, request.RequestId });
        await PostAsync(origin, "cancel", new { invitation.InvitationId });
        await PostAsync(fourth, "complete", new { request.RequestId }, HttpStatusCode.NotFound);
        Assert.Single(await ListAsync(origin));
    }

    [Fact]
    public async Task ReverseQrRequestExpiresBeforeScanWhileInvitationIsStillValidAsync()
    {
        using var origin = _app.Client();
        using var device = _app.Client();
        var request = await QrAsync(device, "device");
        _app.Clock.Now = request.ExpiresAt.AddSeconds(-30);
        var invitation = await StartAsync(origin);
        _app.Clock.Now = request.ExpiresAt;
        await PostAsync(origin, "scan", new { invitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(device, "complete", new { request.RequestId }, HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task ReverseQrRequestDeadlineBoundsApprovalWhenInvitationStartedLaterAsync()
    {
        using var origin = _app.Client();
        using var device = _app.Client();
        var request = await QrAsync(device, "device");
        _app.Clock.Now = request.ExpiresAt.AddSeconds(-30);
        var invitation = await StartAsync(origin);
        var scanned = await ScanAsync(origin, invitation, request);
        Assert.Equal(request.ExpiresAt, scanned.ExpiresAt);
        _app.Clock.Now = request.ExpiresAt;
        await PostAsync(origin, "approve", new { invitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(device, "complete", new { request.RequestId }, HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task ReverseQrInvitationExpiresBeforeScanWhileRequestIsStillValidAsync()
    {
        using var origin = _app.Client();
        using var device = _app.Client();
        var invitation = await StartAsync(origin);
        _app.Clock.Now = _app.Clock.Now.AddSeconds(30);
        var request = await QrAsync(device, "device");
        _app.Clock.Now = invitation.ExpiresAt;
        await PostAsync(origin, "scan", new { invitation.InvitationId, request.RequestId }, HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData(0, HttpStatusCode.NoContent)]
    [InlineData(15000, HttpStatusCode.NotFound)]
    public async Task ReverseQrScanUsesEarliestDeadlineAndApprovalGraceAsync(int milliseconds, HttpStatusCode expected)
    {
        using var origin = _app.Client();
        using var device = _app.Client();
        var invitation = await StartAsync(origin);
        _app.Clock.Now = _app.Clock.Now.AddSeconds(30);
        var request = await QrAsync(device, "device");
        _app.Clock.Now = _app.Clock.Now.AddSeconds(30);
        var scanned = await ScanAsync(origin, invitation, request);
        Assert.Equal(invitation.ExpiresAt, scanned.ExpiresAt);
        var approval = new { invitation.InvitationId, request.RequestId };
        _app.Clock.Now = invitation.ExpiresAt.AddSeconds(-1);
        await PostAsync(origin, "approve", approval);
        _app.Clock.Now = invitation.ExpiresAt.AddMilliseconds(milliseconds);
        await PostAsync(device, "complete", new { request.RequestId }, expected);
    }

    [Fact]
    public async Task ReverseQrCompletionRequiresOriginalBrowserAndNewQrReplacesPriorRequestAsync()
    {
        using var origin = _app.Client();
        var jar = new CookieContainer();
        using var device = _app.Client(jar: jar);
        var stale = await QrAsync(device, "stale");
        var snapshot = new CookieContainer();
        snapshot.Add(ApiOrigin, jar.GetCookies(ApiOrigin));
        using var tab = _app.Client(jar: snapshot);
        var current = await QrAsync(device, "current");
        await PostAsync(tab, "complete", new { stale.RequestId }, HttpStatusCode.NotFound);
        var invitation = await StartAsync(origin);
        await PostAsync(origin, "scan", new { invitation.InvitationId, requestId = stale.RequestId },
            HttpStatusCode.NotFound);
        await ScanAsync(origin, invitation, current);
        await PostAsync(origin, "approve", new { invitation.InvitationId, current.RequestId });
        await PostAsync(tab, "complete", new { current.RequestId }, HttpStatusCode.NotFound);

        var pairingOnly = new CookieContainer();
        pairingOnly.Add(ApiOrigin, jar.GetCookies(ApiOrigin)[PairingCookie]!);
        using var wrongBrowser = _app.Client(jar: pairingOnly);
        await PostAsync(wrongBrowser, "complete", new { current.RequestId }, HttpStatusCode.NotFound);
        var csrfOnly = new CookieContainer();
        csrfOnly.Add(ApiOrigin, jar.GetCookies(ApiOrigin)[BrowserAccess.CsrfCookie]!);
        using var noPairing = _app.Client(jar: csrfOnly);
        await PostAsync(noPairing, "complete", new { current.RequestId }, HttpStatusCode.NotFound);
        await PostAsync(device, "complete", new { current.RequestId });
    }

    [Fact]
    public async Task SignedInOriginCanScanReverseQrForExistingWorkspaceAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var teacher = _app.Client(await _app.IssueAsync(workspace));
        using var device = _app.Client();
        var request = await QrAsync(device, "new lab");
        var invitation = await StartAsync(teacher);
        Assert.False(invitation.CreatesWorkspace);
        var scanned = await ScanAsync(teacher, invitation, request);
        Assert.Equal("new lab", scanned.DeviceName);
        await PostAsync(teacher, "approve", new { invitation.InvitationId, request.RequestId });
        await PostAsync(device, "complete", new { request.RequestId });
        var devices = await ListAsync(teacher);
        Assert.Equal(2, devices.Length);
        Assert.Equal("new lab", Assert.Single(devices, d => !d.IsCurrent).Name);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(1, await db.Workspaces.CountAsync(Token));
    }

    [Fact]
    public async Task ReverseQrValidatesInputAndRejectsAuthenticatedDevicesAsync()
    {
        using var device = _app.Client();
        using var signedIn = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        await PostAsync(device, "qr", new { deviceName = new string('a', 49) }, HttpStatusCode.BadRequest);
        await PostAsync(device, "qr", new { deviceName = "lab\n" }, HttpStatusCode.BadRequest);
        await PostAsync(signedIn, "qr", new { deviceName = "lab" }, HttpStatusCode.Conflict);
        await PostAsync(device, "scan", new { invitationId = Guid.Empty, requestId = Guid.NewGuid() },
            HttpStatusCode.BadRequest);
        await PostAsync(device, "scan", new { invitationId = Guid.NewGuid(), requestId = Guid.Empty },
            HttpStatusCode.BadRequest);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.False(await db.Pairings.AnyAsync(Token));
    }

    [Theory]
    [InlineData("qr")]
    [InlineData("scan")]
    public async Task ReverseQrActionsRequireCsrfAndLimitAttemptsAcrossClientsAsync(string action)
    {
        using var client = _app.Client();
        object body = action == "qr"
            ? new { deviceName = "lab" }
            : new { invitationId = Guid.NewGuid(), requestId = Guid.NewGuid() };
        using var denied = await client.PostAsJsonAsync(PairingPath + action, body, Token);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        var expected = action == "qr" ? HttpStatusCode.OK : HttpStatusCode.NotFound;
        for (var attempt = 0; attempt < 5; attempt++)
        {
            await PostAsync(client, action, body, expected);
        }
        using var other = _app.Client();
        await PostAsync(other, action, body, HttpStatusCode.TooManyRequests);
    }
}
