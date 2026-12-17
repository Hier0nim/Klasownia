namespace Klasownia.Api.Auth;

/// <summary>Write one message per request in the private directory created by devenv up.</summary>
internal sealed class DevelopmentMailbox(IConfiguration configuration) : ICodeMail
{
    public async Task<bool> SendAsync(string recipient, string code, bool linking, CancellationToken cancellationToken)
    {
        var directory = configuration["MailPickupPath"];
        if (!Directory.Exists(directory))
        {
            return false;
        }
        var path = Path.Combine(directory, $"{Guid.CreateVersion7():N}.txt");
        var purpose = linking ? "link" : "sign-in";
        try
        {
            await File.WriteAllTextAsync(path, $"To: {recipient}\nPurpose: {purpose}\nCode: {code}\n", cancellationToken);
            return true;
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }
}
