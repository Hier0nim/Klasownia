using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Klasownia.Api.Sync;

/// <summary>Common request identity and baseline. The device must match the authenticated session.</summary>
internal abstract record SyncCommand
{
    public required Guid WorkspaceId { get; init; }
    public required Guid DeviceId { get; init; }
    public required long Generation { get; init; }
    public required Guid MutationId { get; init; }
    public required long BaseCursor { get; init; }

    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true,
        NumberHandling = JsonNumberHandling.Strict,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        PropertyNameCaseInsensitive = false,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        AllowDuplicateProperties = false,
    };

    internal const long MaxCounter = 9_007_199_254_740_991;

    internal static bool IsId(string? value) => Guid.TryParseExact(value, "D", out var id) &&
        id != Guid.Empty && id.ToString("D") == value;

    // Force decoding even of unknown values. Preserve nested nulls and private teaching extensions.
    internal static bool SafeValue(JsonElement value)
    {
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                return value.EnumerateObject().All(pair => pair.Name is not ("constructor" or "prototype" or "__proto__") &&
                    SafeValue(pair.Value));
            case JsonValueKind.Array:
                return value.EnumerateArray().All(SafeValue);
            case JsonValueKind.String:
                return value.GetString() is not null;
            case JsonValueKind.Number:
                // Browser numbers fit in 25 ASCII characters. Limit padding without rewriting digits.
                var token = value.GetRawText().AsSpan();
                if (token.Length > 64)
                {
                    return false;
                }
                var number = value.GetDouble();
                if (number == 0)
                {
                    // A nonzero significand must not underflow to zero in the browser.
                    var exponent = token.IndexOfAny('e', 'E');
                    return !(exponent < 0 ? token : token[..exponent]).ContainsAnyInRange('1', '9');
                }
                return double.IsFinite(number) && (!double.IsInteger(number) || Math.Abs(number) <= SyncCommand.MaxCounter);
            default:
                return true;
        }
    }

    // Fixed domain and operation, 16 authenticated device bytes, then the original request to EOF.
    internal static byte[] Digest(string operation, Guid authenticatedDevice, ReadOnlySpan<byte> body)
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        hash.AppendData(Encoding.UTF8.GetBytes($"TeachingCommand:{operation}\0"));
        hash.AppendData(authenticatedDevice.ToByteArray(bigEndian: true));
        hash.AppendData(body);
        return hash.GetHashAndReset();
    }
}
