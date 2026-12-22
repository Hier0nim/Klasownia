using System.Text.Json.Serialization;

namespace Klasownia.Api.Classroom;

internal static class GamesJson
{
    internal static readonly System.Text.Json.JsonSerializerOptions Options = new(System.Text.Json.JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.Strict,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        AllowDuplicateProperties = false,
        MaxDepth = 72,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };
}
