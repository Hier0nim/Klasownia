using System.Text.Json;
using Klasownia.Api.Sync;

namespace Klasownia.Api.Classes;

/// <summary>Explicit projections keep technical IDs separate from imported fields, including namesakes.</summary>
internal static class ClassRows
{
    internal sealed record Parent(string SourceId, string Name,
        bool? Archived, JsonElement? Extensions);
    internal sealed record Child(string SourceId, string Name,
        bool? Temporary, bool? Absent, JsonElement? Extensions);

    private sealed record PupilMetadata(bool? Temporary = null, bool? Absent = null, JsonElement? Extensions = null);

    private static PupilMetadata ParseMetadata(string value) =>
        JsonSerializer.Deserialize<PupilMetadata>(value, SyncCommand.Json) ?? throw new JsonException();

    internal static string? Metadata(bool? temporary, bool? absent, JsonElement? extensions) =>
        temporary is null && absent is null && extensions is null ? null :
            JsonSerializer.Serialize(new PupilMetadata(temporary, absent, extensions), SyncCommand.Json);

    internal static Parent Read(TeachingClass row, RowProtector protector)
    {
        var cells = protector.ForClass(row.RowId);
        return new Parent(cells.Read("source-id", row.SourceIdCipher!),
            cells.Read("name", row.NameCipher!), row.Archived, row.MetadataCipher is null ? null :
                JsonElement.Parse(cells.Read("metadata", row.MetadataCipher)));
    }

    internal static Child Read(ClassPupil row, RowProtector protector)
    {
        var cells = protector.ForPupil(row.ClassId, row.RowId);
        var metadata = row.MetadataCipher is null ? null :
            ParseMetadata(cells.Read("metadata", row.MetadataCipher));
        return new Child(cells.Read("source-id", row.SourceIdCipher!),
            cells.Read("name", row.NameCipher!), metadata?.Temporary, metadata?.Absent, metadata?.Extensions);
    }
}
