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
    /// Contents is the browser's serialized JSON object. Keys must use opaque IDs, not teaching names.
    /// </summary>
    internal sealed record Change(string Key, long ExpectedRevision, int Version, string Contents);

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

    public bool IsValid() => WorkspaceId != Guid.Empty && MutationId != Guid.Empty &&
        Generation is >= 0 and <= MaxCounter && BaseCursor is >= 0 and <= MaxCounter &&
        Changes is [{ Version: 1, ExpectedRevision: >= 0 and <= MaxCounter } change] && ValidKey(change.Key);

    /// <summary>Require a JSON object and reject the same unsafe fields as browser parseSavedJson.</summary>
    /// <exception cref="JsonException">The serialized contents are malformed.</exception>
    public static bool ValidContents(ReadOnlySpan<byte> contents)
    {
        var reader = new Utf8JsonReader(contents);
        if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
        {
            return false;
        }
        while (reader.Read())
        {
            if (reader.TokenType != JsonTokenType.PropertyName)
            {
                continue;
            }
            // Decode the entire name: prefix comparisons can skip an unpaired surrogate.
            string? name;
            try
            {
                name = reader.GetString();
            }
            catch (InvalidOperationException) when (reader.ValueIsEscaped)
            {
                return false;
            }
            if (name is "__proto__" or "prototype" or "constructor")
            {
                return false;
            }
        }
        return true;
    }

    private static bool ValidKey(string key)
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
