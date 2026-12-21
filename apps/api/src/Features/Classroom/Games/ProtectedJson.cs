using System.Text.Json;

namespace Klasownia.Api.Classroom;

/// <summary>Typed JSON payloads sealed inside the existing row cipher cells.</summary>
internal static class ProtectedJson
{
    internal static byte[] Seal<T>(RowProtector.Cells cells, string field, T value) =>
        cells.Protect(field, JsonSerializer.Serialize(value, GamesJson.Options));

    internal static T Open<T>(RowProtector.Cells cells, string field, byte[] blob) =>
        JsonSerializer.Deserialize<T>(cells.Read(field, blob), GamesJson.Options) ??
        throw new JsonException("Missing protected value.");

    internal static byte[]? Extras(RowProtector.Cells cells, string field,
        Dictionary<string, JsonElement>? extra) =>
        extra is { Count: > 0 } ? Seal(cells, field, extra) : null;

    internal static Dictionary<string, JsonElement>? Extras(RowProtector.Cells cells, string field,
        byte[]? blob)
    {
        if (blob is null)
        {
            return null;
        }
        var result = Open<Dictionary<string, JsonElement>>(cells, field, blob);
        return result.Count == 0 ? null : result;
    }
}
