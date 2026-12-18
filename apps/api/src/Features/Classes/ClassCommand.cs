using System.Text.Json;
using Klasownia.Api.Sync;

namespace Klasownia.Api.Classes;

/// <summary>Bind only the fields for the selected route. Imported IDs never identify a stored row.</summary>
internal abstract record ClassCommand : SyncCommand
{
    public required Guid ClassId { get; init; }

    protected abstract bool ValidFields();

    internal sealed record Create : ClassCommand
    {
        public required int Position { get; init; }
        public required string Name { get; init; }
        public required string SourceId { get; init; }
        public required Pupil[] Pupils { get; init; }
        public bool? Archived { get; init; }
        public JsonElement? Extensions { get; init; }

        protected override bool ValidFields()
        {
            var ids = new HashSet<Guid>();
            return Position >= 0 && SourceId.Length is >= 1 and <= 128 && ValidExtras(Extensions, parent: true) &&
                Pupils.All(p => p is not null && ids.Add(p.PupilId) && p.SourceId.Length is >= 1 and <= 128 &&
                    ValidExtras(p.Extensions, parent: false));
        }
    }

    internal sealed record Pupil(Guid PupilId, string SourceId, string Name, bool? Temporary = null,
        bool? Absent = null, JsonElement? Extensions = null);

    internal sealed record RenamePupil : ClassCommand
    {
        public required Guid PupilId { get; init; }
        public required long ExpectedRevision { get; init; }
        public required string Name { get; init; }

        // The browser checks JS trim() for blank edits, but only CR and LF break a roster line.
        protected override bool ValidFields() => ExpectedRevision is > 0 and <= SyncCommand.MaxCounter &&
            !Name.AsSpan().ContainsAny('\r', '\n') &&
            Name.Any(c => c != '\uFEFF' && (c == '\u0085' || !char.IsWhiteSpace(c)));
    }

    internal sealed record Delete : ClassCommand
    {
        public required long ExpectedRevision { get; init; }

        protected override bool ValidFields() => ExpectedRevision > 0 && ExpectedRevision <= BaseCursor;
    }

    internal static ClassCommand? Parse<T>(ReadOnlyMemory<byte> body) where T : ClassCommand
    {
        using var document = JsonDocument.Parse(body, new JsonDocumentOptions { AllowDuplicateProperties = false });
        var root = document.RootElement;
        CheckFields(root);
        if (root.TryGetProperty("pupils", out var pupils))
        {
            foreach (var pupil in pupils.EnumerateArray())
            {
                CheckFields(pupil);
            }
        }
        var input = root.Deserialize<T>(Json);
        return input is not null && input.Generation is >= 0 and <= SyncCommand.MaxCounter &&
            input.BaseCursor is >= 0 and <= SyncCommand.MaxCounter && input.ValidFields() ? input : null;
    }

    // Typed binding loses the distinction between absent and null flags, and between 0 and -0.
    private static void CheckFields(JsonElement row)
    {
        foreach (var field in row.EnumerateObject())
        {
            if (field.Value.ValueKind == JsonValueKind.Null ||
                (field.Value.ValueKind == JsonValueKind.Number && field.Value.GetRawText() == "-0") ||
                (field.Name is "workspaceId" or "deviceId" or "mutationId" or "classId" or "pupilId" &&
                    !IsId(field.Value.GetString())))
            {
                throw new JsonException();
            }
        }
    }

    private static bool ValidExtras(JsonElement? extras, bool parent)
    {
        if (extras is null)
        {
            return true;
        }
        return extras.Value.ValueKind == JsonValueKind.Object && extras.Value.EnumerateObject().All(entry =>
            entry.Name is not ("id" or "name") && (parent
                ? entry.Name is not ("students" or "archived" or "theme" or "preferences")
                : entry.Name is not ("absent" or "temporary"))) && SafeValue(extras.Value);
    }
}
