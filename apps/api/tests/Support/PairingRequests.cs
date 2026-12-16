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

    internal static async Task<Reviewed> ReviewAsync(HttpClient client, Started request)
    {
        using var response = await PairAsync(client, "review", new { request.Code });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = (await response.Content.ReadFromJsonAsync<Reviewed>(Token))!;
        Assert.Equal(request.Id, result.Id);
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

    internal sealed record Started(string Code, Guid Id, DateTimeOffset ExpiresAt);
    internal sealed record Reviewed(Guid Id, string ReviewToken, bool CreatesWorkspace);
}
