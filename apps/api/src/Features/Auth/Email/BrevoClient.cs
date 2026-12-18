using System.Net.Mail;

namespace Klasownia.Api.Auth;

internal sealed class BrevoClient(HttpClient client, IConfiguration configuration) : ICodeMail
{
    /// <summary>Send one transactional email. Never return provider errors or message contents to the caller.</summary>
    public async Task<bool> SendAsync(string recipient, string code, bool linking, CancellationToken cancellationToken)
    {
        var key = configuration["Brevo:ApiKey"];
        var sender = configuration["Brevo:SenderEmail"];
        if (string.IsNullOrWhiteSpace(key) || key.Any(char.IsControl) || !MailAddress.TryCreate(sender, out _))
        {
            return false;
        }

        var purpose = linking ? "połączenia adresu e-mail z kontem" : "logowania";
        using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.brevo.com/v3/smtp/email");
        request.Headers.Add("api-key", key);
        request.Content = JsonContent.Create(new
        {
            sender = new { email = sender, name = "Klasownia" },
            to = new[] { new { email = recipient } },
            subject = $"Klasownia: kod do {purpose}",
            textContent = $"Kod do {purpose}: {code}\nKod jest ważny przez 10 minut. Nie udostępniaj go innym osobom.",
        });
        try
        {
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            return response.IsSuccessStatusCode;
        }
        catch (HttpRequestException)
        {
            return false;
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return false;
        }
    }
}
