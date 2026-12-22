using System.Net;
using System.Net.Http.Json;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;

namespace Klasownia.Api.Tests.Support;

internal static class PairingRequests
{
    internal const string PairingPath = "/api/auth/pairing/";

    internal static async Task<Started> StartAsync(HttpClient client)
    {
        using var response = await PairAsync(client, "start", null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<Started>(Token))!;
    }

    internal static async Task<Approval> RequestAsync(HttpClient origin, HttpClient requester) =>
        await JoinAsync(requester, await StartAsync(origin));

    internal static async Task<Joined> QrAsync(HttpClient device, string? deviceName = null)
    {
        using var response = await PairAsync(device, "qr", new { deviceName });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = (await response.Content.ReadFromJsonAsync<Joined>(Token))!;
        Assert.Matches("^[0-9]{6}$", result.ComparisonCode);
        return result;
    }

    internal static async Task<Pending> ScanAsync(HttpClient origin, Started invitation, Joined request)
    {
        using var response = await PairAsync(origin, "scan",
            new { invitation.InvitationId, requestId = request.RequestId });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = (await response.Content.ReadFromJsonAsync<Pending>(Token))!;
        Assert.Equal(request.RequestId, result.RequestId);
        Assert.Equal(request.ComparisonCode, result.ComparisonCode);
        return result;
    }

    internal static async Task<Approval> JoinAsync(HttpClient client, Started invitation, string? deviceName = null,
        bool qr = false)
    {
        using var response = await PairAsync(client, "join", qr
            ? new { invitation.InvitationId, deviceName } : new { invitation.Code, deviceName });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = (await response.Content.ReadFromJsonAsync<Joined>(Token))!;
        Assert.Equal(invitation.ExpiresAt, result.ExpiresAt);
        Assert.Matches("^[0-9]{6}$", result.ComparisonCode);
        return new Approval(invitation.InvitationId, result.RequestId, result.ComparisonCode);
    }

    internal static async Task<Pending> PendingAsync(HttpClient origin, Approval approval)
    {
        using var response = await PairAsync(origin, "pending", new { approval.InvitationId });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = (await response.Content.ReadFromJsonAsync<Pending>(Token))!;
        Assert.Equal(approval.RequestId, result.RequestId);
        Assert.Equal(approval.ComparisonCode, result.ComparisonCode);
        return result;
    }

    internal static async Task PostAsync(HttpClient client, string action, object? body,
        HttpStatusCode expected = HttpStatusCode.NoContent) => Assert.Equal(expected, await SendAsync(client, action, body));

    internal static async Task<HttpStatusCode> SendAsync(HttpClient client, string action, object? body)
    {
        using var response = await PairAsync(client, action, body);
        return response.StatusCode;
    }

    internal static async Task<HttpResponseMessage> PairAsync(HttpClient client, string action, object? body)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, PairingPath + action);
        request.Headers.Add(CsrfHeader, await CsrfAsync(client));
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }
        return await client.SendAsync(request, Token);
    }

    internal sealed record Started(string Code, Guid InvitationId, DateTimeOffset ExpiresAt, bool CreatesWorkspace);
    internal sealed record Approval(Guid InvitationId, Guid RequestId, string ComparisonCode)
    {
        internal object Body => new { InvitationId, RequestId };
    }
    internal sealed record Joined(Guid RequestId, string ComparisonCode, DateTimeOffset ExpiresAt);
    internal sealed record Pending(Guid RequestId, string ComparisonCode, string? DeviceName, DateTimeOffset ExpiresAt);
}
