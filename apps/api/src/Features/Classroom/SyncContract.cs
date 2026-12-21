using System.Text.Json;
using System.Text.Json.Serialization;

namespace Klasownia.Api.Classroom;

internal static class SyncContract
{
    internal sealed record Head(Guid WorkspaceId, Guid Generation,
        [property: JsonNumberHandling(JsonNumberHandling.Strict)] long Cursor, bool EmailLinked, bool CanInitialUpload);
    internal sealed record Guard(RecordAddress Target, string Expected);
    internal sealed record GameBase(string GameId, JsonElement Value);
    internal sealed record Batch(Guid WorkspaceId, Guid Generation, Guid BatchId, Guard[] Guards, Change[] Changes,
        GameBase[]? GameBases = null);
    internal sealed record Replacement(Guid WorkspaceId, Guid Generation, Guid BatchId,
        [property: JsonNumberHandling(JsonNumberHandling.Strict)] long Cursor, Entry[] Records);
    internal sealed record Entry(RecordAddress Target, JsonElement Value);
    internal sealed record Receipt(Guid WorkspaceId, Guid Generation, Guid BatchId,
        [property: JsonNumberHandling(JsonNumberHandling.Strict)] long Cursor);
    internal sealed record Row(string Kind, RecordAddress Target, object Value, Guid Version);
    internal sealed record Pull(Guid WorkspaceId, Guid Generation,
        [property: JsonNumberHandling(JsonNumberHandling.Strict)] long Cursor, List<Row> Records, List<Guard> Deleted);

    [JsonPolymorphic(TypeDiscriminatorPropertyName = "op")]
    [JsonDerivedType(typeof(Put), "put")]
    [JsonDerivedType(typeof(Remove), "remove")]
    internal abstract record Change(RecordAddress Target, string Expected);
    internal sealed record Put(RecordAddress Target, string Expected, JsonElement Value) : Change(Target, Expected);
    internal sealed record Remove(RecordAddress Target, string Expected) : Change(Target, Expected);

    internal static readonly JsonSerializerOptions Strict = new(JsonSerializerDefaults.Web)
    {
        AllowOutOfOrderMetadataProperties = true,
        AllowDuplicateProperties = false,
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true,
        NumberHandling = JsonNumberHandling.Strict,
        PropertyNameCaseInsensitive = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
    };

    internal static Batch Initial(Replacement input)
    {
        var changes = input.Records.Select(row => row is null ? throw new InvalidEditException() :
            new Put(row.Target, "absent", row.Value)).ToArray();
        return new(input.WorkspaceId, input.Generation, input.BatchId, [], changes);
    }

    internal static Edit Validate(Batch input, bool replacing, IReadOnlyDictionary<Target, RecordRevision> revisions)
    {
        var seen = new HashSet<Target>();
        var changes = new Dictionary<Target, Mutation>();
        if (input.Changes.Length == 0 || input.Guards.Length + input.Changes.Length > 50000)
        {
            throw new InvalidEditException();
        }

        Target Check(RecordAddress address, string expected)
        {
            var target = address.Key();
            if (!seen.Add(target))
            {
                throw new InvalidEditException();
            }
            if (expected != "absent")
            {
                RecordAddress.Uuid(expected);
            }
            if (revisions.TryGetValue(target, out var current)
                ? current.Deleted || current.Version.ToString("D") != expected
                : expected != "absent")
            {
                throw new StaleEditException();
            }
            return target;
        }

        foreach (var guard in input.Guards)
        {
            if (guard is null)
            {
                throw new InvalidEditException();
            }
            Check(guard.Target, guard.Expected);
        }
        foreach (var change in input.Changes)
        {
            if (change is null)
            {
                throw new InvalidEditException();
            }
            var target = Check(change.Target, change.Expected);
            if (change is Put put)
            {
                if (put.Value.ValueKind != JsonValueKind.Object)
                {
                    throw new InvalidEditException();
                }
                changes.Add(target, new(target, change.Expected, put.Value));
            }
            else
            {
                if (change.Expected == "absent" ||
                    target.Kind is "timer" or "quick" or "score" or "schedule" or "occupancy" or "play")
                {
                    throw new InvalidEditException();
                }
                changes.Add(target, new(target, change.Expected, null));
            }
        }
        foreach (var target in changes.Keys)
        {
            string[] dependencies = target.Kind switch
            {
                "scope" => ["lifecycle"],
                "lifecycle" => ["scope"],
                "name" or "membership" => ["scope", "lifecycle"],
                "order" or "profile" or "session" => ["scope", "lifecycle", "membership"],
                "draw" or "division" => ["scope", "lifecycle", "membership", "order", "session"],
                "schedule" or "occupancy" => ["play"],
                "score" => ["play", "schedule", "occupancy"],
                _ => [],
            };
            if (dependencies.Any(kind => !seen.Contains(new(kind, target.Id))))
            {
                throw new InvalidEditException();
            }
        }
        if (replacing && (!seen.Contains(new("timer")) || seen.Count(t => t.Kind == "quick") != 4))
        {
            throw new InvalidEditException();
        }
        return new(input.WorkspaceId, input.BatchId, replacing, seen, changes);
    }
}
