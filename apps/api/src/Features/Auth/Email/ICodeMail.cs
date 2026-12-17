namespace Klasownia.Api.Auth;

internal interface ICodeMail
{
    /// <summary>Return true only after delivery succeeds. Never log the recipient or code.</summary>
    public Task<bool> SendAsync(string recipient, string code, bool linking, CancellationToken cancellationToken);
}
