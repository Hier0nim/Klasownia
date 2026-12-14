using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Auth;

[Index(nameof(EmailHash), nameof(ExpiresUtc))]
internal sealed class EmailChallenge
{
    // A database copy cannot verify guesses. A process restart requires a fresh code.
    private static readonly byte[] CodeKey = RandomNumberGenerator.GetBytes(32);

    public Guid Id { get; init; } = Guid.NewGuid();
    public required byte[] EmailHash { get; init; }
    public required string BrowserKey { get; init; }
    public Guid? SessionId { get; init; }
    public required DateTime ExpiresUtc { get; init; }
    public byte[]? CodeHash { get; private set; }
    public int AttemptsLeft { get; private set; }

    /// <summary>Activate only after the provider has accepted the message.</summary>
    public void Activate(string code)
    {
        CodeHash = Hash(code);
        AttemptsLeft = 5;
    }

    /// <summary>Consume one guess, or all remaining guesses on success.</summary>
    public bool TryVerify(string? code)
    {
        if (AttemptsLeft == 0 || CodeHash is null)
        {
            return false;
        }
        AttemptsLeft--;
        var valid = code is { Length: 6 } && code.All(char.IsAsciiDigit) &&
            CryptographicOperations.FixedTimeEquals(CodeHash, Hash(code));
        if (valid || AttemptsLeft == 0)
        {
            AttemptsLeft = 0;
            CodeHash = null;
        }
        return valid;
    }

    public static string GenerateCode() =>
        RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", CultureInfo.InvariantCulture);

    private byte[] Hash(string code) => HMACSHA256.HashData(CodeKey, Encoding.ASCII.GetBytes($"{Id:N}:{code}"));
}
