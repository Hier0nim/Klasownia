using System.Text.Json;

namespace Klasownia.Api.Classroom;

internal sealed record ScopeValue(string Scope, string? Tool);
internal sealed record LifecycleValue(string State);
internal sealed record NameValue(string? Name);
internal sealed record MembershipValue(Guid[] ParticipantIds);
internal sealed record OrderValue(Guid[] ParticipantIds);
internal sealed record SessionValue(Guid[] AbsentIds, Guid[] GuestIds);
internal sealed record ProfileValue(string DisplayName, long Label, bool Guest);
internal sealed record QuickValue(Guid? GroupId);
internal sealed record CapturedValue(Guid ParticipantId, string DisplayName, long Label, bool? Guest);

internal sealed record DrawValue(
    string Status, Guid? WinnerId, Guid[] Queue, int NoRepeat, string? Mode,
    Guid[]? Served, CapturedValue[]? Captured, Guid[]? DrawnIds)
{
    internal bool Realized => Status == "realized";
}

internal sealed record DivisionTeamValue(Guid TeamId, Guid[] ParticipantIds, string? Name, int? Color);

internal sealed record DivisionValue(
    bool Realized, string? Mode, int? Value, int? Count, int? Size,
    DivisionTeamValue[] Teams, Guid[] Pins, CapturedValue[]? Captured);

internal sealed record ArrangementPersonValue(
    Guid ParticipantId, string DisplayName, long Label, bool Guest);

internal sealed record ArrangementValue(
    string Name, Guid SourceGroupId, DivisionValue Division, ArrangementPersonValue[] People);

internal sealed record ParsedMutation(Target Target, Mutation Mutation, bool IsRemove, object? Value)
{
    internal string Expected => Mutation.Expected;
}

internal static class GroupTargets
{
    internal const string Scope = "scope";
    internal const string Lifecycle = "lifecycle";
    internal const string Name = "name";
    internal const string Membership = "membership";
    internal const string Order = "order";
    internal const string Session = "session";
    internal const string Profile = "profile";
    internal const string Quick = "quick";
    internal const string Draw = "draw";
    internal const string Division = "division";
    internal const string Arrangement = "arrangement";

    internal static readonly string[] CoreKinds =
        [Lifecycle, Name, Membership, Order, Session, Draw, Division];

    internal static readonly string[] AllKinds =
        [Scope, Lifecycle, Name, Membership, Order, Session, Profile, Quick, Draw, Division, Arrangement];

    private static readonly HashSet<string> Own = new(AllKinds, StringComparer.Ordinal);
    private static readonly HashSet<string> GroupOwners = new(
        [Scope, Lifecycle, Name, Membership, Order, Session, Profile, Draw, Division], StringComparer.Ordinal);

    internal static readonly string[] Tools = ["losik", "sklady", "gramy", "ocenomat"];

    internal static bool IsOwn(string? kind) => kind is not null && Own.Contains(kind);

    internal static bool HasGroupOwner(Target target) => GroupOwners.Contains(target.Kind);

    internal static void ValidateOwn(Target target)
    {
        if (!IsOwn(target.Kind))
        {
            throw new InvalidEditException();
        }
        switch (target.Kind)
        {
            case Profile:
                _ = ValueParser.ParseUuid(target.Id);
                _ = ValueParser.ParseUuid(target.Child);
                break;
            case Quick:
                if (!Tools.Contains(target.Id, StringComparer.Ordinal) || target.Child.Length != 0)
                {
                    throw new InvalidEditException();
                }
                break;
            default:
                _ = ValueParser.ParseUuid(target.Id);
                if (target.Child.Length != 0)
                {
                    throw new InvalidEditException();
                }
                break;
        }
    }

    internal static Guid GroupId(Target target) => ValueParser.ParseUuid(target.Id);

    internal static Guid ParticipantId(Target target) => ValueParser.ParseUuid(target.Child);

    internal static Guid OwnerId(Target target) => ValueParser.ParseUuid(target.Id);

    internal static Target Group(string kind, Guid groupId) => new(kind, groupId.ToString("D"), "");

    internal static Target ProfileOf(Guid groupId, Guid participantId) =>
        new(Profile, groupId.ToString("D"), participantId.ToString("D"));

    internal static Target QuickOf(string tool) => new(Quick, tool, "");

    internal static Target ArrangementOf(Guid arrangementId) =>
        new(Arrangement, arrangementId.ToString("D"), "");
}

internal static class ValueParser
{
    internal const int MaxNameLength = 120;
    internal const int MaxListLength = 1000;
    internal const int MaxCount = 1_000_000;
    internal const long MaxSafeInteger = 9_007_199_254_740_991;

    internal static bool IsCanonicalUuid(string? value)
    {
        if (value is null || value.Length != 36)
        {
            return false;
        }
        for (var i = 0; i < value.Length; i++)
        {
            var c = value[i];
            if (i is 8 or 13 or 18 or 23)
            {
                if (c != '-')
                {
                    return false;
                }
            }
            else if (!(c is >= '0' and <= '9' or >= 'a' and <= 'f'))
            {
                return false;
            }
        }
        return true;
    }

    internal static Guid ParseUuid(string? value, string label = "value")
    {
        if (!IsCanonicalUuid(value) || !Guid.TryParseExact(value, "D", out var parsed))
        {
            throw new InvalidEditException();
        }
        return parsed;
    }

    private static Guid ParseUuidElement(JsonElement value, string label) => value.ValueKind switch
    {
        JsonValueKind.String => ParseUuid(ReadString(value, label), label),
        _ => throw new InvalidEditException(),
    };

    private static string ReadString(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.String)
        {
            throw new InvalidEditException();
        }
        try
        {
            return value.GetString() ?? throw new InvalidEditException();
        }
        catch (InvalidOperationException)
        {
            throw new InvalidEditException();
        }
    }

    private static Dictionary<string, JsonElement> ReadObject(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Object)
        {
            throw new InvalidEditException();
        }
        var result = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        foreach (var property in value.EnumerateObject())
        {
            if (!result.TryAdd(property.Name, property.Value))
            {
                throw new InvalidEditException();
            }
        }
        return result;
    }

    private static Dictionary<string, JsonElement> ReadClosed(
        JsonElement value, string label, params string[] allowed)
    {
        var result = ReadObject(value);
        foreach (var key in result.Keys)
        {
            if (Array.IndexOf(allowed, key) < 0)
            {
                throw new InvalidEditException();
            }
        }
        return result;
    }

    private static bool IsJsWhitespace(char c) =>
        c is '\u0009' or '\u000A' or '\u000B' or '\u000C' or '\u000D' or '\u0020' or '\u00A0' or
            '\u1680' or '\u2028' or '\u2029' or '\u202F' or '\u205F' or '\u3000' or '\uFEFF' ||
        c is >= '\u2000' and <= '\u200A';

    internal static string ParseName(JsonElement value, string label)
    {
        var text = ReadString(value, label);
        if (text.Length is 0 or > MaxNameLength)
        {
            throw new InvalidEditException();
        }
        var start = 0;
        while (start < text.Length && IsJsWhitespace(text[start]))
        {
            start++;
        }
        var end = text.Length;
        while (end > start && IsJsWhitespace(text[end - 1]))
        {
            end--;
        }
        if (start == end || start != 0 || end != text.Length)
        {
            throw new InvalidEditException();
        }
        foreach (var c in text)
        {
            if (c < 0x20 || c == 0x7f)
            {
                throw new InvalidEditException();
            }
        }
        return text;
    }

    private static string ParseTeamName(JsonElement value, string label)
    {
        var text = ReadString(value, label);
        if (text.Length > MaxNameLength)
        {
            throw new InvalidEditException();
        }
        foreach (var c in text)
        {
            if (c < 0x20 || c == 0x7f)
            {
                throw new InvalidEditException();
            }
        }
        return text;
    }

    private static int ParseInteger(JsonElement value, long min, long max, string label)
    {
        if (value.ValueKind != JsonValueKind.Number)
        {
            throw new InvalidEditException();
        }
        var raw = value.GetRawText();
        if (raw.Length > 64)
        {
            throw new InvalidEditException();
        }
        double number;
        try
        {
            number = value.GetDouble();
        }
        catch (Exception error) when (error is FormatException or OverflowException or InvalidOperationException)
        {
            throw new InvalidEditException();
        }
        if (!double.IsFinite(number))
        {
            throw new InvalidEditException();
        }
        if (number == 0)
        {
            var exponent = raw.IndexOfAny(['e', 'E']);
            var significand = exponent < 0 ? raw : raw[..exponent];
            if (significand.Any(c => c is >= '1' and <= '9'))
            {
                throw new InvalidEditException();
            }
        }
        if (Math.Truncate(number) != number || number < min || number > max ||
            Math.Abs(number) > MaxSafeInteger)
        {
            throw new InvalidEditException();
        }
        return checked((int)Math.Truncate(number));
    }

    private static int ParseNonNegative(JsonElement value, int max, string label) =>
        ParseInteger(value, 0, max, label);

    private static int ParseDivisionSetting(JsonElement value, string label)
    {
        var setting = ParseNonNegative(value, MaxListLength, label);
        if (setting == 0)
        {
            throw new InvalidEditException();
        }
        return setting;
    }

    private static long ParseLabel(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.Number || value.GetRawText().Length > 64)
        {
            throw new InvalidEditException();
        }
        double number;
        try
        {
            number = value.GetDouble();
        }
        catch (Exception error) when (error is FormatException or OverflowException or InvalidOperationException)
        {
            throw new InvalidEditException();
        }
        if (!double.IsFinite(number) || Math.Truncate(number) != number || number < 1 ||
            number > MaxSafeInteger)
        {
            throw new InvalidEditException();
        }
        return checked((long)number);
    }

    private static bool ParseBool(JsonElement value, string label) => value.ValueKind switch
    {
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => throw new InvalidEditException(),
    };

    private static string ParseToolOwner(JsonElement value, string label)
    {
        var tool = ReadString(value, label);
        if (!GroupTargets.Tools.Contains(tool, StringComparer.Ordinal))
        {
            throw new InvalidEditException();
        }
        return tool;
    }

    private static T[] ParseDenseArray<T>(JsonElement value, string label,
        Func<JsonElement, string, T> parse)
    {
        if (value.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidEditException();
        }
        var length = value.GetArrayLength();
        if (length > MaxListLength)
        {
            throw new InvalidEditException();
        }
        var result = new T[length];
        var index = 0;
        foreach (var item in value.EnumerateArray())
        {
            result[index] = parse(item, $"{label}[{index}]");
            index++;
        }
        return result;
    }

    private static Guid[] ParseUuidList(JsonElement value, string label) =>
        ParseDenseArray(value, label, ParseUuidElement);

    private static Guid[] ParseUniqueUuidList(JsonElement value, string label)
    {
        var ids = ParseUuidList(value, label);
        if (new HashSet<Guid>(ids).Count != ids.Length)
        {
            throw new InvalidEditException();
        }
        return ids;
    }

    private static CapturedValue[] ParseCapturedProfiles(
        JsonElement value, string label, bool includeGuest)
    {
        var entries = ParseDenseArray(value, label, (item, itemLabel) =>
        {
            var objectValue = includeGuest
                ? ReadClosed(item, itemLabel, "participantId", "displayName", "label", "guest")
                : ReadClosed(item, itemLabel, "participantId", "displayName", "label");
            bool? guest = null;
            if (includeGuest && objectValue.TryGetValue("guest", out var guestValue))
            {
                guest = ParseBool(guestValue, $"{itemLabel}.guest");
            }
            var participantId = ParseUuidElement(Required(objectValue, "participantId", itemLabel),
                $"{itemLabel}.participantId");
            var displayName = ParseName(Required(objectValue, "displayName", itemLabel),
                $"{itemLabel}.displayName");
            var labelValue = ParseLabel(Required(objectValue, "label", itemLabel), $"{itemLabel}.label");
            return new CapturedValue(participantId, displayName, labelValue, guest);
        });
        if (entries.Length == 0 || new HashSet<Guid>(entries.Select(e => e.ParticipantId)).Count != entries.Length)
        {
            throw new InvalidEditException();
        }
        return entries;
    }

    private static JsonElement Required(Dictionary<string, JsonElement> objectValue, string key, string label)
    {
        if (!objectValue.TryGetValue(key, out var value))
        {
            throw new InvalidEditException();
        }
        return value;
    }

    internal static object ParseValue(string kind, JsonElement value)
    {
        try
        {
            return kind switch
            {
                GroupTargets.Scope => ParseScope(value),
                GroupTargets.Lifecycle => ParseLifecycle(value),
                GroupTargets.Name => ParseNameValue(value),
                GroupTargets.Membership => ParseMembership(value),
                GroupTargets.Order => ParseOrder(value),
                GroupTargets.Session => ParseSession(value),
                GroupTargets.Profile => ParseProfile(value),
                GroupTargets.Quick => ParseQuick(value),
                GroupTargets.Draw => ParseDraw(value),
                GroupTargets.Division => ParseDivision(value),
                GroupTargets.Arrangement => ParseArrangement(value),
                _ => throw new InvalidEditException(),
            };
        }
        catch (InvalidOperationException)
        {
            throw new InvalidEditException();
        }
        catch (FormatException)
        {
            throw new InvalidEditException();
        }
    }

    private static ScopeValue ParseScope(JsonElement value)
    {
        var obj = ReadClosed(value, "scope", "scope", "tool");
        var scope = ReadString(Required(obj, "scope", "scope"), "scope.scope");
        if (scope is not ("quick" or "named" or "class"))
        {
            throw new InvalidEditException();
        }
        var toolValue = Required(obj, "tool", "scope");
        var tool = toolValue.ValueKind == JsonValueKind.Null
            ? null
            : ParseToolOwner(toolValue, "scope.tool");
        return new ScopeValue(scope, tool);
    }

    private static NameValue ParseNameValue(JsonElement value)
    {
        var obj = ReadClosed(value, "name", "name");
        var nameValue = Required(obj, "name", "name");
        return new NameValue(nameValue.ValueKind == JsonValueKind.Null
            ? null
            : ParseName(nameValue, "name.name"));
    }

    private static LifecycleValue ParseLifecycle(JsonElement value)
    {
        var obj = ReadClosed(value, "lifecycle", "state");
        var state = ReadString(Required(obj, "state", "lifecycle"), "lifecycle.state");
        if (state is not ("active" or "archived"))
        {
            throw new InvalidEditException();
        }
        return new LifecycleValue(state);
    }

    private static MembershipValue ParseMembership(JsonElement value)
    {
        var obj = ReadClosed(value, "membership", "participantIds");
        return new MembershipValue(ParseUniqueUuidList(
            Required(obj, "participantIds", "membership"), "membership.participantIds"));
    }

    private static OrderValue ParseOrder(JsonElement value)
    {
        var obj = ReadClosed(value, "order", "participantIds");
        return new OrderValue(ParseUniqueUuidList(
            Required(obj, "participantIds", "order"), "order.participantIds"));
    }

    private static SessionValue ParseSession(JsonElement value)
    {
        var obj = ReadClosed(value, "session", "absentIds", "guestIds");
        return new SessionValue(
            ParseUniqueUuidList(Required(obj, "absentIds", "session"), "session.absentIds"),
            ParseUniqueUuidList(Required(obj, "guestIds", "session"), "session.guestIds"));
    }

    private static ProfileValue ParseProfile(JsonElement value)
    {
        var obj = ReadClosed(value, "profile", "displayName", "label", "guest");
        return new ProfileValue(
            ParseName(Required(obj, "displayName", "profile"), "profile.displayName"),
            ParseLabel(Required(obj, "label", "profile"), "profile.label"),
            ParseBool(Required(obj, "guest", "profile"), "profile.guest"));
    }

    private static QuickValue ParseQuick(JsonElement value)
    {
        var obj = ReadClosed(value, "quick", "groupId");
        var groupValue = Required(obj, "groupId", "quick");
        return new QuickValue(groupValue.ValueKind == JsonValueKind.Null
            ? null
            : ParseUuidElement(groupValue, "quick.groupId"));
    }

    private static DrawValue ParseDraw(JsonElement value)
    {
        var obj = ReadObject(value);
        var status = Required(obj, "status", "draw");
        if (status.ValueKind == JsonValueKind.String && status.GetString() == "empty")
        {
            _ = ReadClosed(value, "draw", "status");
            return new DrawValue("empty", null, [], 0, null, null, null, null);
        }
        if (status.ValueKind != JsonValueKind.String || status.GetString() != "realized")
        {
            throw new InvalidEditException();
        }
        obj = ReadClosed(value, "draw",
            "status", "winnerId", "queue", "noRepeat", "mode", "served", "captured", "drawnIds");
        string? mode = null;
        if (obj.TryGetValue("mode", out var modeValue))
        {
            mode = ReadString(modeValue, "draw.mode");
            if (mode is not ("single" or "queue"))
            {
                throw new InvalidEditException();
            }
        }
        Guid[]? served = null;
        if (obj.TryGetValue("served", out var servedValue))
        {
            served = ParseUniqueUuidList(servedValue, "draw.served");
        }
        Guid[]? drawnIds = null;
        if (obj.TryGetValue("drawnIds", out var drawnValue))
        {
            drawnIds = ParseUniqueUuidList(drawnValue, "draw.drawnIds");
        }
        var winnerValue = Required(obj, "winnerId", "draw");
        var winnerId = winnerValue.ValueKind == JsonValueKind.Null
            ? (Guid?)null
            : ParseUuidElement(winnerValue, "draw.winnerId");
        CapturedValue[]? captured = null;
        if (obj.TryGetValue("captured", out var capturedValue))
        {
            captured = ParseCapturedProfiles(capturedValue, "draw.captured", includeGuest: false);
        }
        var queue = ParseUniqueUuidList(Required(obj, "queue", "draw"), "draw.queue");
        var noRepeat = ParseNonNegative(Required(obj, "noRepeat", "draw"), MaxCount, "draw.noRepeat");
        if (drawnIds is not null && drawnIds.Length != noRepeat)
        {
            throw new InvalidEditException();
        }
        return new DrawValue("realized", winnerId, queue, noRepeat, mode, served, captured, drawnIds);
    }

    private static DivisionValue ParseDivision(JsonElement value)
    {
        var obj = ReadObject(value);
        var statusValue = Required(obj, "status", "division");
        var status = ReadString(statusValue, "division.status");
        if (status == "empty")
        {
            obj = ReadClosed(value, "division", "status", "mode", "count", "size");
            string? mode = null;
            if (obj.TryGetValue("mode", out var modeValue))
            {
                mode = ReadString(modeValue, "division.mode");
                if (mode is not ("count" or "size"))
                {
                    throw new InvalidEditException();
                }
            }
            int? count = obj.TryGetValue("count", out var countValue)
                ? ParseDivisionSetting(countValue, "division.count")
                : null;
            int? size = obj.TryGetValue("size", out var sizeValue)
                ? ParseDivisionSetting(sizeValue, "division.size")
                : null;
            return new DivisionValue(false, mode, null, count, size, [], [], null);
        }
        if (status != "realized")
        {
            throw new InvalidEditException();
        }
        obj = ReadClosed(value, "division",
            "status", "mode", "value", "count", "size", "teams", "pins", "captured");
        var realMode = ReadString(Required(obj, "mode", "division"), "division.mode");
        if (realMode is not ("count" or "size"))
        {
            throw new InvalidEditException();
        }
        var setting = ParseDivisionSetting(Required(obj, "value", "division"), "division.value");
        int? optionalCount = obj.TryGetValue("count", out var oc)
            ? ParseDivisionSetting(oc, "division.count")
            : null;
        int? optionalSize = obj.TryGetValue("size", out var os)
            ? ParseDivisionSetting(os, "division.size")
            : null;
        var teams = ParseDenseArray(Required(obj, "teams", "division"), "division.teams",
            (item, itemLabel) =>
            {
                var team = ReadClosed(item, itemLabel, "teamId", "participantIds", "name", "color");
                var teamId = ParseUuidElement(Required(team, "teamId", itemLabel), $"{itemLabel}.teamId");
                var participantIds = ParseUniqueUuidList(
                    Required(team, "participantIds", itemLabel), $"{itemLabel}.participantIds");
                string? name = team.TryGetValue("name", out var nameValue)
                    ? ParseTeamName(nameValue, $"{itemLabel}.name")
                    : null;
                int? color = team.TryGetValue("color", out var colorValue)
                    ? ParseNonNegative(colorValue, MaxCount, $"{itemLabel}.color")
                    : null;
                return new DivisionTeamValue(teamId, participantIds, name, color);
            });
        if (teams.Length == 0 || new HashSet<Guid>(teams.Select(t => t.TeamId)).Count != teams.Length)
        {
            throw new InvalidEditException();
        }
        if (realMode == "count" && teams.Length != setting)
        {
            throw new InvalidEditException();
        }
        var assigned = new HashSet<Guid>();
        foreach (var team in teams)
        {
            if (realMode == "size" && team.ParticipantIds.Length > setting)
            {
                throw new InvalidEditException();
            }
            foreach (var participantId in team.ParticipantIds)
            {
                if (!assigned.Add(participantId))
                {
                    throw new InvalidEditException();
                }
            }
        }
        if (assigned.Count > MaxListLength)
        {
            throw new InvalidEditException();
        }
        var pins = ParseUniqueUuidList(Required(obj, "pins", "division"), "division.pins");
        foreach (var pin in pins)
        {
            if (!assigned.Contains(pin))
            {
                throw new InvalidEditException();
            }
        }
        CapturedValue[]? captured = null;
        if (obj.TryGetValue("captured", out var capturedValue))
        {
            captured = ParseCapturedProfiles(capturedValue, "division.captured", includeGuest: true);
            foreach (var capture in captured)
            {
                if (!assigned.Contains(capture.ParticipantId) || pins.Contains(capture.ParticipantId))
                {
                    throw new InvalidEditException();
                }
            }
        }
        return new DivisionValue(true, realMode, setting, optionalCount, optionalSize, teams, pins, captured);
    }

    private static ArrangementValue ParseArrangement(JsonElement value)
    {
        var obj = ReadClosed(value, "arrangement", "name", "sourceGroupId", "division", "people");
        var name = ParseName(Required(obj, "name", "arrangement"), "arrangement.name");
        var sourceGroupId = ParseUuidElement(
            Required(obj, "sourceGroupId", "arrangement"), "arrangement.sourceGroupId");
        var division = ParseDivision(Required(obj, "division", "arrangement"));
        if (!division.Realized)
        {
            throw new InvalidEditException();
        }
        var missing = division.Teams.SelectMany(t => t.ParticipantIds).ToHashSet();
        foreach (var capture in division.Captured ?? [])
        {
            missing.Remove(capture.ParticipantId);
        }
        var labels = new HashSet<long>();
        var people = ParseDenseArray(Required(obj, "people", "arrangement"), "arrangement.people",
            (item, itemLabel) =>
            {
                var person = ReadObject(item);
                if (!person.Remove("participantId", out var idValue))
                {
                    throw new InvalidEditException();
                }
                var participantId = ParseUuidElement(idValue, $"{itemLabel}.participantId");
                var profile = ParseProfile(JsonSerializer.SerializeToElement(
                    person.ToDictionary(p => p.Key, p => p.Value), new JsonSerializerOptions(JsonSerializerDefaults.Web)));
                if (!missing.Remove(participantId) || !labels.Add(profile.Label))
                {
                    throw new InvalidEditException();
                }
                return new ArrangementPersonValue(
                    participantId, profile.DisplayName, profile.Label, profile.Guest);
            });
        if (missing.Count != 0)
        {
            throw new InvalidEditException();
        }
        return new ArrangementValue(name, sourceGroupId, division, people);
    }
}
