using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;

namespace Klasownia.Api;

internal sealed class Workspace
{
    public Workspace(Guid id)
    {
        if (id == Guid.Empty)
        {
            throw new ArgumentException("A workspace needs a stable ID.", nameof(id));
        }

        Id = id;
    }

    [DatabaseGenerated(DatabaseGeneratedOption.None)]
    public Guid Id { get; private set; }
    public long Generation { get; set; }
    public long Cursor { get; set; }

    /// <summary>Highest pruned commit. Older baselines cannot safely identify retries.</summary>
    public long MinimumCursor { get; set; }
    public DateTimeOffset CreatedAt { get; set; }

    public byte[]? EmailHash { get; set; }
    public byte[]? RecoveryKeyHash { get; set; }

    [ConcurrencyCheck]
    public byte[]? WrappedKey { get; private set; }

    /// <summary>Only the first write can create a key. Never replace an unreadable envelope.</summary>
    internal AesGcm OpenKey(IDataProtectionProvider provider, bool createIfMissing = false)
    {
        var protector = provider.CreateProtector("WorkspaceKey.v1", Id.ToString("D"));
        if (WrappedKey is null && (!createIfMissing || Cursor != 1))
        {
            throw new CryptographicException("Missing workspace key.");
        }

        var key = WrappedKey is null ? RandomNumberGenerator.GetBytes(32) : protector.Unprotect(WrappedKey);
        try
        {
            WrappedKey ??= protector.Protect(key);
            return new AesGcm(key, 16);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }
}
