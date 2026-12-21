using System.Buffers;
using System.Text;
using System.Text.Json;

namespace Klasownia.Api.Classroom;

internal sealed record ParsedCabinetTask(string Id, string Title, string Url);

internal sealed record ParsedCabinetBox(string Id, string TaskId, bool Opened);

internal sealed record ParsedCabinetRound(long Number, IReadOnlyList<ParsedCabinetBox> Boxes);

internal sealed record ParsedCabinetStudent(
    string Id,
    string Name,
    long? Label,
    bool? Temporary,
    bool? Absent,
    string? ExtrasJson);

internal sealed record ParsedCabinetSession(
    string Mode,
    IReadOnlyList<string> Drawn,
    IReadOnlyList<string> Queue,
    string Current,
    IReadOnlyList<string> Served,
    string RoundId,
    string RosterKey,
    string? RosterLabel,
    IReadOnlyList<ParsedCabinetStudent> Students,
    IReadOnlyList<ParsedCabinetStudent>? Roster,
    IReadOnlyList<ParsedCabinetStudent>? Guests,
    string? ExtrasJson);

internal sealed record ParsedCabinet(
    string Id,
    string Name,
    int Color,
    bool? Demo,
    IReadOnlyList<ParsedCabinetTask> Tasks,
    ParsedCabinetRound? Round,
    ParsedCabinetSession? Session);

internal sealed record ParsedTimer(
    string Status,
    string Mode,
    long WorkMs,
    long RestMs,
    long Count,
    bool Sound,
    string? Phase,
    long? Round,
    long? DeadlineMs,
    long? RemainingMs);

/// <summary>Strict JSON and web record validation for the cabinet and timer record values.</summary>
internal static class CabinetValues
{
    internal const long MaxSafeInteger = 9_007_199_254_740_991;
    private const int MaxJsonDepth = 32;
    private const int MaxRecordIdLength = 128;
    private const int MaxTaskCount = 24;
    private const int MaxTaskTitleLength = 100;
    private const int MaxUrlLength = 1800;
    private const int MaxUrlBytes = 2331;
    private const int MaxSetNameLength = 45;
    private const int MaxColors = 5;
    private const long MaxTimerDurationMs = 24 * 60 * 60 * 1000;
    private const long MaxTimerCount = 1000;

    internal static string[]? ValidateTarget(Target target)
    {
        if (target.Kind == "cabinet")
        {
            if (!IsRecordId(target.Id) || target.Child.Length != 0)
            {
                throw Invalid("cabinet target requires one non-empty cabinetId of at most 128 characters.");
            }
            return null;
        }
        if (target.Kind == "timer")
        {
            if (target.Id.Length != 0 || target.Child.Length != 0)
            {
                throw Invalid("timer target does not accept an ID.");
            }
            return [];
        }
        return null;
    }

    internal static ParsedCabinet ParseCabinet(JsonElement value, string cabinetId, string label)
    {
        ValidateJson(value, label);
        var root = ClosedObject(value, label, "machine", "session");
        var machine = ClosedObject(Required(root, "machine", label), $"{label}.machine",
            "id", "name", "color", "demo", "tasks", "round");
        var id = RecordId(Required(machine, "id", $"{label}.machine"), $"{label}.machine.id");
        if (id != cabinetId)
        {
            throw Invalid($"{label}.machine.id must match cabinetId.");
        }

        var rawName = String(Required(machine, "name", $"{label}.machine"), $"{label}.machine.name");
        if (rawName.Length == 0 || rawName.Length > MaxSetNameLength ||
            rawName.Trim().Length == 0)
        {
            throw Invalid($"{label}.machine.name length or content is out of bounds.");
        }
        var colorValue = Required(machine, "color", $"{label}.machine");
        var color = checked((int)Integer(colorValue, 0, MaxColors - 1, $"{label}.machine.color"));
        bool? demo = null;
        if (machine.TryGetValue("demo", out var rawDemo))
        {
            if (rawDemo.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            {
                throw Invalid($"{label}.machine.demo must be a boolean.");
            }
            demo = rawDemo.GetBoolean();
        }

        var taskIds = new HashSet<string>(StringComparer.Ordinal);
        var tasks = ParseArray(Required(machine, "tasks", $"{label}.machine"), $"{label}.machine.tasks",
            MaxTaskCount, "tasks", (item, path) =>
            {
                var task = LooseObject(item, path);
                var taskId = RecordId(Required(task, "id", path), $"{path}.id");
                if (!taskIds.Add(taskId))
                {
                    throw Invalid($"{label}.machine.tasks must not repeat a task ID.");
                }
                var title = String(Required(task, "title", path), $"{path}.title");
                if (title.Length > MaxTaskTitleLength)
                {
                    throw Invalid($"{path}.title length is out of bounds.");
                }
                var url = String(Required(task, "url", path), $"{path}.url");
                if (!ValidUrl(url))
                {
                    throw Invalid($"{path}.url is not a valid QR link.");
                }
                return new ParsedCabinetTask(taskId, title, url);
            });

        var roundValue = Required(machine, "round", $"{label}.machine");
        ParsedCabinetRound? round = null;
        if (roundValue.ValueKind != JsonValueKind.Null)
        {
            var roundObject = LooseObject(roundValue, $"{label}.machine.round");
            var number = Integer(Required(roundObject, "number", $"{label}.machine.round"), 1,
                MaxSafeInteger, $"{label}.machine.round.number");
            var boxesValue = Required(roundObject, "boxes", $"{label}.machine.round");
            if (boxesValue.ValueKind != JsonValueKind.Array)
            {
                throw Invalid($"{label}.machine.round.boxes must be an array.");
            }
            var boxCount = boxesValue.GetArrayLength();
            if (tasks.Count == 0 || boxCount != tasks.Count)
            {
                throw Invalid($"{label}.machine.round must assign every task exactly once.");
            }
            var boxes = new List<ParsedCabinetBox>(boxCount);
            var boxIds = new HashSet<string>(StringComparer.Ordinal);
            var assigned = new HashSet<string>(StringComparer.Ordinal);
            var index = 0;
            foreach (var item in boxesValue.EnumerateArray())
            {
                var path = $"{label}.machine.round.boxes[{index++}]";
                var box = LooseObject(item, path);
                var boxId = RecordId(Required(box, "id", path), $"{path}.id");
                if (!boxIds.Add(boxId))
                {
                    throw Invalid($"{label}.machine.round.boxes must not repeat a box ID.");
                }
                var taskId = String(Required(box, "taskId", path), $"{path}.taskId");
                if (!taskIds.Contains(taskId) || !assigned.Add(taskId))
                {
                    throw Invalid($"{path}.taskId must assign one existing task at most once.");
                }
                var opened = Boolean(Required(box, "opened", path), $"{path}.opened");
                boxes.Add(new ParsedCabinetBox(boxId, taskId, opened));
            }
            round = new ParsedCabinetRound(number, boxes);
        }

        ParsedCabinetSession? session = null;
        if (root.TryGetValue("session", out var sessionValue))
        {
            session = ParseSession(sessionValue, $"{label}.session");
            if (round is null || session.RoundId != round.Boxes[0].Id)
            {
                throw Invalid($"{label}.session must belong to the current locker round.");
            }
        }

        return new ParsedCabinet(id, rawName.Trim(), color, demo, tasks, round, session);
    }

    internal static ParsedTimer ParseTimer(JsonElement value, string label)
    {
        ValidateJson(value, label);
        if (value.ValueKind != JsonValueKind.Object)
        {
            throw Invalid($"{label} must be an object.");
        }
        if (!value.TryGetProperty("status", out var statusValue))
        {
            throw Invalid($"{label}.status is required.");
        }
        var status = String(statusValue, $"{label}.status");
        if (status is not ("stopped" or "running" or "paused" or "finished"))
        {
            throw Invalid($"{label}.status must be stopped, running, paused or finished.");
        }
        var statusFields = status switch
        {
            "running" => new[] { "status", "settings", "phase", "round", "deadlineMs" },
            "paused" => new[] { "status", "settings", "phase", "round", "remainingMs" },
            _ => new[] { "status", "settings" },
        };
        var root = ClosedObject(value, label, statusFields);
        var settingsObject = ClosedObject(Required(root, "settings", label), $"{label}.settings",
            "mode", "workMs", "restMs", "count", "sound");
        var mode = String(Required(settingsObject, "mode", $"{label}.settings"), $"{label}.settings.mode");
        if (mode is not ("single" or "interval"))
        {
            throw Invalid($"{label}.settings.mode must be single or interval.");
        }
        var workMs = Integer(Required(settingsObject, "workMs", $"{label}.settings"), 1,
            MaxTimerDurationMs, $"{label}.settings.workMs");
        var restMs = Integer(Required(settingsObject, "restMs", $"{label}.settings"), 0,
            MaxTimerDurationMs, $"{label}.settings.restMs");
        var count = Integer(Required(settingsObject, "count", $"{label}.settings"), 1,
            MaxTimerCount, $"{label}.settings.count");
        var sound = Boolean(Required(settingsObject, "sound", $"{label}.settings"), $"{label}.settings.sound");
        if (status is "stopped" or "finished")
        {
            return new ParsedTimer(status, mode, workMs, restMs, count, sound, null, null, null, null);
        }
        var round = Integer(Required(root, "round", label), 0, MaxTimerCount, $"{label}.round");
        if (round == 0 || round > count || (mode == "single" && round != 1))
        {
            throw Invalid($"{label}.round must be between 1 and {count}.");
        }
        var phase = String(Required(root, "phase", label), $"{label}.phase");
        if (phase is not ("work" or "rest"))
        {
            throw Invalid($"{label}.phase must be work or rest.");
        }
        if (phase == "rest" && (mode != "interval" || restMs == 0 || round >= count))
        {
            throw Invalid($"{label}.phase rest is allowed only between interval work phases.");
        }
        if (status == "running")
        {
            var deadlineMs = Integer(Required(root, "deadlineMs", label), 0, MaxSafeInteger,
                $"{label}.deadlineMs");
            return new ParsedTimer(status, mode, workMs, restMs, count, sound, phase, round, deadlineMs, null);
        }
        var remainingMs = Integer(Required(root, "remainingMs", label), 1, MaxSafeInteger,
            $"{label}.remainingMs");
        return new ParsedTimer(status, mode, workMs, restMs, count, sound, phase, round, null, remainingMs);
    }

    private static ParsedCabinetSession ParseSession(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.Object)
        {
            throw Invalid($"{label} must be an object.");
        }
        var properties = Values(value, label);
        var known = new HashSet<string>(StringComparer.Ordinal)
        {
            "mode", "drawn", "queue", "current", "served", "roundId", "rosterKey",
            "rosterLabel", "students", "roster", "guests",
        };
        var mode = String(Required(properties, "mode", label), $"{label}.mode");
        if (mode is not ("single" or "queue"))
        {
            throw Invalid($"{label}.mode must be single or queue.");
        }
        var drawn = IdList(Required(properties, "drawn", label), $"{label}.drawn");
        var queue = IdList(Required(properties, "queue", label), $"{label}.queue");
        var current = String(Required(properties, "current", label), $"{label}.current");
        var served = IdList(Required(properties, "served", label), $"{label}.served");
        var roundId = RecordId(Required(properties, "roundId", label), $"{label}.roundId");
        var rosterKey = String(Required(properties, "rosterKey", label), $"{label}.rosterKey");
        string? rosterLabel = null;
        if (properties.TryGetValue("rosterLabel", out var rawLabel))
        {
            rosterLabel = String(rawLabel, $"{label}.rosterLabel");
        }
        var students = StudentList(Required(properties, "students", label), $"{label}.students");
        IReadOnlyList<ParsedCabinetStudent>? roster = null;
        if (properties.TryGetValue("roster", out var rawRoster))
        {
            roster = StudentList(rawRoster, $"{label}.roster");
        }
        IReadOnlyList<ParsedCabinetStudent>? guests = null;
        if (properties.TryGetValue("guests", out var rawGuests))
        {
            guests = StudentList(rawGuests, $"{label}.guests");
        }
        var extras = properties.Where(pair => !known.Contains(pair.Key))
            .ToDictionary(pair => pair.Key, pair => pair.Value, StringComparer.Ordinal);
        var extrasJson = extras.Count == 0 ? null : JsonObjectText(extras);
        return new ParsedCabinetSession(mode, drawn, queue, current, served, roundId, rosterKey,
            rosterLabel, students, roster, guests, extrasJson);
    }

    private static IReadOnlyList<ParsedCabinetStudent> StudentList(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.Array)
        {
            throw Invalid($"{label} must be an array.");
        }
        var result = new List<ParsedCabinetStudent>();
        var index = 0;
        foreach (var item in value.EnumerateArray())
        {
            var path = $"{label}[{index++}]";
            var properties = Values(item, path);
            var id = RecordId(Required(properties, "id", path), $"{path}.id");
            var name = String(Required(properties, "name", path), $"{path}.name");
            long? studentLabel = null;
            if (properties.TryGetValue("label", out var rawLabel))
            {
                studentLabel = Integer(rawLabel, 1, MaxSafeInteger, $"{path}.label");
            }
            bool? temporary = null;
            if (properties.TryGetValue("temporary", out var rawTemporary))
            {
                temporary = Boolean(rawTemporary, $"{path}.temporary");
            }
            bool? absent = null;
            if (properties.TryGetValue("absent", out var rawAbsent))
            {
                absent = Boolean(rawAbsent, $"{path}.absent");
            }
            var known = new HashSet<string>(StringComparer.Ordinal)
            {
                "id", "name", "label", "temporary", "absent",
            };
            var extras = properties.Where(pair => !known.Contains(pair.Key))
                .ToDictionary(pair => pair.Key, pair => pair.Value, StringComparer.Ordinal);
            result.Add(new ParsedCabinetStudent(id, name, studentLabel, temporary, absent,
                extras.Count == 0 ? null : JsonObjectText(extras)));
        }
        return result;
    }

    private static IReadOnlyList<string> IdList(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.Array)
        {
            throw Invalid($"{label} must be an array.");
        }
        var result = new List<string>();
        var index = 0;
        foreach (var item in value.EnumerateArray())
        {
            result.Add(RecordId(item, $"{label}[{index++}]"));
        }
        return result;
    }

    internal static void ValidateJson(JsonElement value, string label)
    {
        VisitJson(value, label, 0);
    }

    private static void VisitJson(JsonElement value, string label, int depth)
    {
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                if (depth >= MaxJsonDepth)
                {
                    throw Invalid($"{label} is nested too deeply.");
                }
                var names = new HashSet<string>(StringComparer.Ordinal);
                foreach (var property in value.EnumerateObject())
                {
                    if (!names.Add(property.Name))
                    {
                        throw Invalid($"{label} repeats field \"{property.Name}\".");
                    }
                    if (property.Name is "constructor" or "prototype" or "__proto__")
                    {
                        throw Invalid($"{label} contains an unsupported field name.");
                    }
                    VisitJson(property.Value, $"{label}.{property.Name}", depth + 1);
                }
                break;
            case JsonValueKind.Array:
                if (depth >= MaxJsonDepth)
                {
                    throw Invalid($"{label} is nested too deeply.");
                }
                var index = 0;
                foreach (var item in value.EnumerateArray())
                {
                    VisitJson(item, $"{label}[{index++}]", depth + 1);
                }
                break;
            case JsonValueKind.String:
                try
                {
                    _ = value.GetString();
                }
                catch (InvalidOperationException)
                {
                    throw Invalid($"{label} contains an invalid string.");
                }
                break;
            case JsonValueKind.Number:
                ValidateNumber(value, label);
                break;
            case JsonValueKind.True:
            case JsonValueKind.False:
            case JsonValueKind.Null:
                break;
            default:
                throw Invalid($"{label} is not a JSON value.");
        }
    }

    private static void ValidateNumber(JsonElement value, string label)
    {
        var token = value.GetRawText().AsSpan();
        if (token.Length > 64)
        {
            throw Invalid($"{label} number is too long.");
        }
        if (!value.TryGetDouble(out var number) || !double.IsFinite(number))
        {
            throw Invalid($"{label} must contain a finite number.");
        }
        if (number == 0)
        {
            var exponent = token.IndexOfAny('e', 'E');
            var significand = exponent < 0 ? token : token[..exponent];
            foreach (var character in significand)
            {
                if (character is >= '1' and <= '9')
                {
                    throw Invalid($"{label} number underflows to zero.");
                }
            }
        }
        if (double.IsInteger(number) && Math.Abs(number) > MaxSafeInteger)
        {
            throw Invalid($"{label} integer is outside the safe range.");
        }
    }

    private static Dictionary<string, JsonElement> Values(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.Object)
        {
            throw Invalid($"{label} must be an object.");
        }
        var result = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        foreach (var property in value.EnumerateObject())
        {
            result.Add(property.Name, property.Value);
        }
        return result;
    }

    private static Dictionary<string, JsonElement> ClosedObject(JsonElement value, string label,
        params string[] allowed)
    {
        var result = Values(value, label);
        foreach (var key in result.Keys)
        {
            if (System.Array.IndexOf(allowed, key) < 0)
            {
                throw Invalid($"{label} has unknown field \"{key}\".");
            }
        }
        return result;
    }

    private static Dictionary<string, JsonElement> LooseObject(JsonElement value, string label)
    {
        return Values(value, label);
    }

    private static JsonElement Required(Dictionary<string, JsonElement> properties, string key, string label)
    {
        return properties.TryGetValue(key, out var value)
            ? value
            : throw Invalid($"{label}.{key} is required.");
    }

    private static string String(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.String)
        {
            throw Invalid($"{label} must be a string.");
        }
        try
        {
            return value.GetString() ?? throw Invalid($"{label} must be a string.");
        }
        catch (InvalidOperationException)
        {
            throw Invalid($"{label} contains an invalid string.");
        }
    }

    private static bool Boolean(JsonElement value, string label)
    {
        if (value.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
        {
            throw Invalid($"{label} must be a boolean.");
        }
        return value.GetBoolean();
    }

    private static long Integer(JsonElement value, long min, long max, string label)
    {
        if (value.ValueKind != JsonValueKind.Number || !value.TryGetDouble(out var number) ||
            !double.IsFinite(number) || Math.Truncate(number) != number ||
            number < min || number > max || Math.Abs(number) > MaxSafeInteger)
        {
            throw Invalid($"{label} must be an integer between {min} and {max}.");
        }
        return (long)number;
    }

    private static string RecordId(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.String)
        {
            throw Invalid($"{label} must be a non-empty string of at most 128 characters.");
        }
        var id = String(value, label);
        if (!IsRecordId(id))
        {
            throw Invalid($"{label} must be a non-empty string of at most 128 characters.");
        }
        return id;
    }

    private static bool IsRecordId(string value)
    {
        return value.Length is > 0 and <= MaxRecordIdLength;
    }

    private static List<T> ParseArray<T>(JsonElement value, string label, int max, string noun,
        Func<JsonElement, string, T> parse)
    {
        if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() > max)
        {
            throw Invalid($"{label} must be an array of at most {max} {noun}.");
        }
        var result = new List<T>();
        var index = 0;
        foreach (var item in value.EnumerateArray())
        {
            result.Add(parse(item, $"{label}[{index++}]"));
        }
        return result;
    }

    private static bool ValidUrl(string value)
    {
        if (value.Length > MaxUrlLength || Encoding.UTF8.GetByteCount(value) > MaxUrlBytes)
        {
            return false;
        }
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri))
        {
            return false;
        }
        return uri.Scheme is "http" or "https" && uri.UserInfo.Length == 0 && uri.Host.Length > 0 &&
            !uri.OriginalString.StartsWith("http:///", StringComparison.OrdinalIgnoreCase) &&
            !uri.OriginalString.StartsWith("https:///", StringComparison.OrdinalIgnoreCase);
    }

    private static string JsonObjectText(IReadOnlyDictionary<string, JsonElement> properties)
    {
        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            foreach (var pair in properties)
            {
                writer.WritePropertyName(pair.Key);
                pair.Value.WriteTo(writer);
            }
            writer.WriteEndObject();
        }
        return Encoding.UTF8.GetString(buffer.WrittenSpan);
    }

    internal static InvalidEditException Invalid(string message) => new();
}
