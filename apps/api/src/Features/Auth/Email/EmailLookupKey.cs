using System.ComponentModel.DataAnnotations.Schema;
using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;

namespace Klasownia.Api.Auth;

internal sealed class EmailLookupKey
{
    private const string Purpose = "EmailLookupKey.v1";

    [DatabaseGenerated(DatabaseGeneratedOption.None)]
    public int Id { get; private init; } = 1;
    public byte[] WrappedKey { get; private init; } = null!;

    private EmailLookupKey() { }

    public static EmailLookupKey Create(IDataProtectionProvider provider)
    {
        var key = RandomNumberGenerator.GetBytes(32);
        try
        {
            return new EmailLookupKey { WrappedKey = provider.CreateProtector(Purpose).Protect(key) };
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }

    /// <summary>Use the same lookup key across Data Protection key rotations.</summary>
    public HMACSHA256 Open(IDataProtectionProvider provider)
    {
        var key = provider.CreateProtector(Purpose).Unprotect(WrappedKey);
        try
        {
            return new HMACSHA256(key);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }
}
