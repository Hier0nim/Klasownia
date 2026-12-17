using System.Globalization;
using System.Security.Cryptography;

namespace Klasownia.Api.Auth;

/// <summary>Uniform six-digit codes for pairing and email verification.</summary>
internal static class OneTimeCode
{
    internal static string Generate() =>
        RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", CultureInfo.InvariantCulture);
}
