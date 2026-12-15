using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Klasownia.Api.Sync;

/// <summary>BaseCursor is the original server baseline, never the browser's local save revision.</summary>
internal sealed record Mutation(Guid WorkspaceId, long Generation, Guid MutationId, long BaseCursor,
    Mutation.Change[] Changes)
{
    /// <summary>
    /// ExpectedRevision zero creates a new key. A previous write acknowledgement can supply a newer
    /// revision than BaseCursor without advancing the read baseline past unseen changes.
    /// Replacements supply version 1 and a serialized JSON object. Deletions supply only Deleted=true
    /// alongside the key and expected revision. Keys must use opaque IDs, not teaching names.
    /// </summary>
    internal sealed record Change(string Key, long ExpectedRevision, int? Version = null, string? Contents = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Deleted = false);

    // Missing generation, base cursor or expected revision must not silently become zero.
    internal static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true,
        NumberHandling = JsonNumberHandling.Strict,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        AllowDuplicateProperties = false,
    };

    internal const long MaxCounter = 9_007_199_254_740_991;

    /// <summary>Bound ordinary saves and their SQL parameter lists. Compare keys exactly as in IndexedDB.</summary>
    public bool IsValid()
    {
        if (WorkspaceId == Guid.Empty || MutationId == Guid.Empty || Generation is < 0 or > MaxCounter ||
            BaseCursor is < 0 or > MaxCounter || Changes.Length is 0 or > 256)
        {
            return false;
        }
        var keys = new HashSet<string>(StringComparer.Ordinal);
        foreach (var change in Changes)
        {
            if (change is null || !ValidKey(change.Key) || !keys.Add(change.Key) ||
                change.ExpectedRevision is < 0 or > MaxCounter)
            {
                return false;
            }
            if (change.Deleted ? change is not { Version: null, Contents: null, ExpectedRevision: > 0 }
                : change is not { Version: 1, Contents: not null })
            {
                return false;
            }
        }
        return true;
    }

    /// <summary>
    /// Stream the typed request into SHA-256. Keep v1 property order and omit Deleted=false so a
    /// single replacement still matches receipts saved before deletion support.
    /// </summary>
    public byte[] Hash()
    {
        using var hash = SHA256.Create();
        using var stream = new CryptoStream(Stream.Null, hash, CryptoStreamMode.Write);
        JsonSerializer.Serialize(stream, this);
        stream.FlushFinalBlock();
        return hash.Hash!;
    }

    /// <summary>Require a JSON object and reject the same unsafe fields as browser parseSavedJson.</summary>
    /// <exception cref="JsonException">The serialized contents are malformed.</exception>
    public static bool ValidContents(ReadOnlySpan<byte> contents, bool checkEscapedStrings = false)
    {
        var reader = new Utf8JsonReader(contents);
        if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
        {
            return false;
        }
        while (reader.Read())
        {
            if (reader.TokenType != JsonTokenType.PropertyName &&
                !(checkEscapedStrings && reader.TokenType == JsonTokenType.String && reader.ValueIsEscaped))
            {
                continue;
            }
            // Decode the entire name: prefix comparisons can skip an unpaired surrogate.
            string? text;
            try
            {
                text = reader.GetString();
            }
            catch (InvalidOperationException) when (reader.ValueIsEscaped)
            {
                return false;
            }
            if (reader.TokenType == JsonTokenType.PropertyName && text is "__proto__" or "prototype" or "constructor")
            {
                return false;
            }
        }
        return true;
    }

    internal static bool ValidKey(string key)
    {
        if (key is "index" or "timer")
        {
            return true;
        }
        var separator = key.IndexOf(':');
        return separator > 0 && (key.Length - separator - 1) is > 0 and <= 128 &&
            key[..separator] is "class" or "cabinet" or "locker" or "losik" or "sklady" or "gramy";
    }
}
