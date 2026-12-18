using System.Collections.Concurrent;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Xunit;

namespace Klasownia.Api.Tests.Support;

internal sealed class BrevoTransport : HttpMessageHandler
{
    public const string Key = "synthetic-brevo-key-16ac";
    public const string Sender = "sender@example.invalid";
    public const string ProviderError = "synthetic-private-provider-response";
    public ConcurrentQueue<(string Address, string Code)> Messages { get; } = new();
    public HttpStatusCode Status { get; set; } = HttpStatusCode.Created;
    public bool ThrowOnSend { get; set; }
    public Func<CancellationToken, Task>? BeforeResponse { get; set; }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        Assert.Equal(HttpMethod.Post, request.Method);
        Assert.Equal("https://api.brevo.com/v3/smtp/email", request.RequestUri?.AbsoluteUri);
        Assert.True(request.Headers.GetValues("api-key").Single() == Key);
        using var document = JsonDocument.Parse(await request.Content!.ReadAsByteArrayAsync(cancellationToken));
        var root = document.RootElement;
        Assert.Equal(Sender, root.GetProperty("sender").GetProperty("email").GetString());
        var recipient = Assert.Single(root.GetProperty("to").EnumerateArray()).GetProperty("email").GetString()!;
        var text = root.GetProperty("textContent").GetString()!;
        var code = Regex.Match(text, @"\b[0-9]{6}\b").Value;
        Assert.Equal(6, code.Length);
        Messages.Enqueue((recipient, code));
        if (BeforeResponse is { } wait)
        {
            await wait(cancellationToken);
        }
        if (ThrowOnSend)
        {
            throw new HttpRequestException(ProviderError);
        }
        return new HttpResponseMessage(Status) { Content = new StringContent(ProviderError) };
    }
}
