using System.Text.Json;
using Kind = System.Text.Json.JsonValueKind;

namespace Klasownia.Api.Sync;

/// <summary>Check the document graph from teaching-documents.ts. Tool-specific rules stay in the browser.</summary>
internal static class TeachingSet
{
    private static readonly string[] Tools = ["losik", "sklady", "gramy"];
    private static readonly JsonDocumentOptions Options = new() { AllowDuplicateProperties = false };

    private static bool Has(JsonElement value, string name, JsonValueKind kind) =>
        value.TryGetProperty(name, out var field) && field.ValueKind == kind;

    public static bool ValidDocument(string key, byte[] bytes)
    {
        using var json = JsonDocument.Parse(bytes, Options);
        var root = json.RootElement;
        if (root.TryGetProperty("theme", out _) || root.TryGetProperty("preferences", out _))
        {
            return false;
        }
        if (key == "index")
        {
            return root.EnumerateObject().All(p => p.Name is "classes" or "machines" or "activeId" or
                "sources" or "lockerSessions" or "activities" or "teamDestination") &&
                Has(root, "sources", Kind.Object) && root.GetProperty("sources").EnumerateObject().All(p =>
                    !Tools.Contains(p.Name) && p.Value.ValueKind == Kind.Object);
        }
        if (key == "timer")
        {
            return Has(root, "mode", Kind.String) && Has(root, "clock", Kind.Object) &&
                Has(root, "round", Kind.Number) && Has(root, "rounds", Kind.Number) && Has(root, "phase", Kind.String);
        }
        var separator = key.IndexOf(':');
        var scope = key[..separator];
        if (scope == "locker")
        {
            // Locker IDs become object properties when the browser assembles a workspace.
            return key is not ("locker:constructor" or "locker:prototype" or "locker:__proto__") &&
                Has(root, "roundId", Kind.String) && Has(root, "students", Kind.Array) && Has(root, "rosterKey", Kind.String);
        }
        if (!Has(root, "id", Kind.String) || !root.GetProperty("id").ValueEquals(key.AsSpan(separator + 1)) ||
            !Has(root, "name", Kind.String))
        {
            return false;
        }
        return scope switch
        {
            "class" => Has(root, "students", Kind.Array),
            "cabinet" => Has(root, "tasks", Kind.Array) && Has(root, "color", Kind.Number) &&
                (Has(root, "round", Kind.Null) || Has(root, "round", Kind.Object)),
            _ => Has(root, "data", Kind.Object) && Activity(scope, root.GetProperty("data")) &&
                (!root.TryGetProperty("roster", out var roster) || roster.ValueKind == Kind.Object),
        };
    }

    private static bool Activity(string tool, JsonElement data) => tool switch
    {
        "losik" => Has(data, "drawn", Kind.Array) && Has(data, "queue", Kind.Array) && Has(data, "served", Kind.Array),
        "sklady" => Has(data, "teams", Kind.Array) && Has(data, "locked", Kind.Array),
        "gramy" => Has(data, "teams", Kind.Array) && Has(data, "matches", Kind.Array),
        _ => false,
    };

    public static bool Complete(FullSet.DocumentSet documents)
    {
        var remaining = documents.Select(d => d.Key).ToHashSet(StringComparer.Ordinal);
        if (!remaining.Remove("index") || !remaining.Remove("timer"))
        {
            return false;
        }
        using var json = JsonDocument.Parse(documents["index"].Contents, Options);
        var index = json.RootElement;
        if (!index.TryGetProperty("activeId", out var cabinet) || (cabinet.ValueKind != Kind.Null &&
            (cabinet.ValueKind != Kind.String || !remaining.Contains($"cabinet:{cabinet.GetString()}"))))
        {
            return false;
        }
        // The browser ignores a team handoff if its originating draft is no longer active.
        if (index.TryGetProperty("teamDestination", out var draft) &&
            (draft.ValueKind != Kind.String || draft.GetString()!.Length is 0 or > 128))
        {
            return false;
        }
        if (!TakeAll(index, "classes", "class") || !TakeAll(index, "machines", "cabinet") ||
            index.GetProperty("machines").GetArrayLength() > 30 ||
            (index.TryGetProperty("lockerSessions", out _) && !TakeAll(index, "lockerSessions", "locker")))
        {
            return false;
        }
        if (index.TryGetProperty("activities", out var activities) && (activities.ValueKind != Kind.Object ||
            activities.EnumerateObject().Any(p => !Tools.Contains(p.Name))))
        {
            return false;
        }
        foreach (var tool in Tools)
        {
            var active = "initial";
            var library = default(JsonElement);
            if (activities.ValueKind == Kind.Object && activities.TryGetProperty(tool, out library))
            {
                if (library.ValueKind != Kind.Object || library.EnumerateObject().Count() != 2 ||
                    !Has(library, "active", Kind.String) || !TakeAll(library, "saved", tool))
                {
                    return false;
                }
                active = library.GetProperty("active").GetString();
            }
            var key = $"{tool}:{active}";
            if (!remaining.Remove(key))
            {
                return false;
            }
            // Without a library the browser reconstructs an unnamed initial activity.
            if (library.ValueKind == Kind.Undefined)
            {
                using var initial = JsonDocument.Parse(documents[key].Contents);
                if (!initial.RootElement.GetProperty("name").ValueEquals(""))
                {
                    return false;
                }
            }
        }
        return remaining.Count == 0;

        // Removing a key twice rejects duplicate references, including a saved active activity.
        bool TakeAll(JsonElement parent, string name, string scope) => Has(parent, name, Kind.Array) &&
            parent.GetProperty(name).EnumerateArray().All(id => id.ValueKind == Kind.String &&
                remaining.Remove($"{scope}:{id.GetString()}"));
    }
}
