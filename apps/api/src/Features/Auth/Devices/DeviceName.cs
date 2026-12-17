using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;

namespace Klasownia.Api.Auth;

internal static class DeviceName
{
    /// <summary>Blank means unnamed. Reject controls even at the edges and count UTF-16 units after trimming.</summary>
    internal static bool TryNormalize(string? input, out string? name)
    {
        name = string.IsNullOrWhiteSpace(input) ? null : input.Trim();
        return name is not { Length: > 48 } && input?.Any(char.IsControl) != true;
    }

    /// <summary>A damaged label must not prevent listing or revoking a device.</summary>
    internal static string? Read(IDataProtector protector, string value)
    {
        try
        {
            return protector.Unprotect(value);
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    internal static IDataProtector ForPairing(IDataProtectionProvider keys, Guid id) =>
        keys.CreateProtector("Pairing.DeviceName.v1", id.ToString("D"));

    internal static IDataProtector ForSession(IDataProtectionProvider keys, Guid workspaceId, Guid id) =>
        keys.CreateProtector("DeviceSession.Name.v1", workspaceId.ToString("D"), id.ToString("D"));
}
