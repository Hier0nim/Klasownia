using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

namespace Klasownia.Api.Tests.Support;

internal static class BrowserRequests
{
    internal const string WebOrigin = "https://klasownia.pl";
    internal const string Devices = "/api/auth/devices";
    internal const string Logout = "/api/auth/logout";
    internal const string CsrfHeader = "X-CSRF-Token";
    internal static readonly Uri ApiOrigin = new("https://api.klasownia.pl");
    internal static CancellationToken Token => TestContext.Current.CancellationToken;

    internal static void AssertCors(HttpResponseMessage response)
    {
        Assert.Equal(WebOrigin, response.Headers.GetValues("Access-Control-Allow-Origin").Single());
        Assert.Equal("true", response.Headers.GetValues("Access-Control-Allow-Credentials").Single());
    }

    internal static async Task<string> CsrfAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<Csrf>("/api/auth/csrf", Token))!.Token;

    internal static async Task<Device[]> ListAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<Device[]>(Devices, Token))!;

    internal sealed record Csrf(string Token);
    internal sealed record Device(Guid Id, bool IsCurrent, DateTimeOffset CreatedAt, string? Name);

    internal static async Task AssertDeviceLimitAsync(HttpResponseMessage response, int limit)
    {
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.False(response.Headers.Contains("Set-Cookie"));
        var error = await response.Content.ReadFromJsonAsync<JsonElement>(Token);
        Assert.Equal("deviceLimitExceeded", error.GetProperty("code").GetString());
        Assert.Equal(limit, error.GetProperty("limit").GetInt32());
    }
}
