using System.Globalization;
using System.Text.Json;

namespace Klasownia.Api.Classroom;

/// <summary>Decode a game record exactly like the web tournament schema and playable-fixture rules.</summary>
internal static class GameWireParser
{
    private const long MaxSafeInteger = 9_007_199_254_740_991;

    private static readonly string[] GameKeys = ["header", "data", "roster", "archived"];
    private static readonly string[] HeaderKeys = ["id", "name"];
    private static readonly string[] RosterKeys = ["classId", "label", "students", "excluded"];
    private static readonly string[] StudentKeys = ["id", "name", "label", "temporary", "absent"];
    private static readonly string[] TeamKeys = ["teamId", "name", "members", "color"];
    private static readonly string[] ClockKeys = ["seconds", "left", "ends"];
    private static readonly string[] FixtureKeys =
        ["a", "b", "slot", "court", "score", "clock", "done", "started", "resumeOnSession", "teams"];
    private static readonly string[] TournamentKeys =
        ["teams", "matches", "courts", "duration", "minutes", "change", "score", "stage", "courtChoices"];

    internal static GameWire.Game Parse(JsonElement value, string gameId, string label)
    {
        var fields = WireParser.Closed(value, label, GameKeys);
        var header = ParseHeader(WireParser.Required(fields, "header", label), $"{label}.header");
        if (header.Id != gameId)
        {
            WireParser.Invalid($"{label}.header.id must match gameId.");
        }
        var data = ParseTournament(WireParser.Required(fields, "data", label), $"{label}.data");
        var roster = fields.TryGetValue("roster", out var rosterElement) ?
            ParseRoster(rosterElement, $"{label}.roster") : null;
        bool? archived = fields.TryGetValue("archived", out var archivedElement) ?
            WireParser.Boolean(archivedElement, $"{label}.archived") : null;
        var game = new GameWire.Game
        {
            Header = header,
            Data = data,
            Roster = roster,
            Archived = archived,
        };
        Validate(game, label);
        return game;
    }

    internal static void Validate(GameWire.Game game, string label)
    {
        var data = game.Data;
        var teams = data.Teams.Length;
        foreach (var match in data.Matches)
        {
            if (match.A == match.B || match.A >= teams || match.B >= teams ||
                match.Court > data.Courts || (!match.Done && match.Teams is not null) ||
                !(match.Started || match.Done ||
                    (match.ResumeOnSession != true && match.Clock.Ends == 0 &&
                        match.Clock.Left == match.Clock.Seconds &&
                        !match.Score.Any(value => value != 0))))
            {
                WireParser.Invalid($"{label}.data has an invalid fixture arrangement.");
            }
        }
        if (data.CourtChoices is not null)
        {
            foreach (var (key, index) in data.CourtChoices)
            {
                if (!IsCourtKey(key, data.Courts) || index >= data.Matches.Length)
                {
                    WireParser.Invalid($"{label}.data.courtChoices is out of bounds.");
                }
            }
        }
        if (!HasPlayableFixtures(data))
        {
            WireParser.Invalid($"{label} has conflicting court assignments.");
        }
    }

    internal static bool HasPlayableFixtures(GameWire.Tournament game)
    {
        if (game.Stage is not ("live" or "paused"))
        {
            return true;
        }
        var courts = Math.Min(game.Courts, game.Teams.Length / 2);
        for (var index = 0; index < game.Matches.Length; index++)
        {
            var match = game.Matches[index];
            if (match.Done || !match.Started)
            {
                continue;
            }
            if (match.Court > courts || !CanPlayOn(game, index, match.Court))
            {
                return false;
            }
        }
        return true;
    }

    private static bool CanPlayOn(GameWire.Tournament game, int index, long court)
    {
        var match = game.Matches[index];
        if (match.Done || (match.Started && match.Court != court))
        {
            return false;
        }
        for (var otherIndex = 0; otherIndex < game.Matches.Length; otherIndex++)
        {
            if (index == otherIndex)
            {
                continue;
            }
            var other = game.Matches[otherIndex];
            if (!other.Done && other.Started &&
                (other.Court == court || SharesTeam(match, other)))
            {
                return false;
            }
        }
        return true;
    }

    private static bool SharesTeam(GameWire.Fixture first, GameWire.Fixture second) =>
        first.A == second.A || first.A == second.B || first.B == second.A || first.B == second.B;

    private static bool IsCourtKey(string key, int courts)
    {
        var trimmed = key.Trim();
        if (trimmed.Length == 0)
        {
            return false;
        }
        if (!double.TryParse(trimmed, NumberStyles.Float, CultureInfo.InvariantCulture,
                out var number))
        {
            return false;
        }
        return double.IsFinite(number) && Math.Truncate(number) == number &&
            number >= 1 && number <= courts;
    }

    private static GameWire.Header ParseHeader(JsonElement value, string label)
    {
        var properties = WireParser.Object(value, label);
        var fields = Known(properties, HeaderKeys);
        return new GameWire.Header
        {
            Id = WireParser.UiId(WireParser.Required(fields, "id", label), $"{label}.id"),
            Name = WireParser.String(WireParser.Required(fields, "name", label), $"{label}.name"),
        };
    }

    private static GameWire.Roster ParseRoster(JsonElement value, string label)
    {
        var properties = WireParser.Object(value, label);
        var fields = Known(properties, RosterKeys);
        return new GameWire.Roster
        {
            ClassId = WireParser.String(WireParser.Required(fields, "classId", label),
                $"{label}.classId"),
            Label = WireParser.String(WireParser.Required(fields, "label", label), $"{label}.label"),
            Students = ParseArray(WireParser.Required(fields, "students", label),
                $"{label}.students", ParseStudent),
            Excluded = ParseUiIdArray(WireParser.Required(fields, "excluded", label),
                $"{label}.excluded"),
            Extra = WireParser.Extras(properties, RosterKeys, label),
        };
    }

    private static GameWire.Student ParseStudent(JsonElement value, string label)
    {
        var properties = WireParser.Object(value, label);
        var fields = Known(properties, StudentKeys);
        return new GameWire.Student
        {
            Id = WireParser.UiId(WireParser.Required(fields, "id", label), $"{label}.id"),
            Name = WireParser.String(WireParser.Required(fields, "name", label), $"{label}.name"),
            Label = fields.TryGetValue("label", out var labelValue) ?
                WireParser.SafeInteger(labelValue, $"{label}.label", 1) : null,
            Temporary = fields.TryGetValue("temporary", out var temporary) ?
                WireParser.Boolean(temporary, $"{label}.temporary") : null,
            Absent = fields.TryGetValue("absent", out var absent) ?
                WireParser.Boolean(absent, $"{label}.absent") : null,
            Extra = WireParser.Extras(properties, StudentKeys, label),
        };
    }

    internal static GameWire.Team ParseTeam(JsonElement value, string label)
    {
        var properties = WireParser.Object(value, label);
        var fields = Known(properties, TeamKeys);
        return new GameWire.Team
        {
            TeamId = fields.TryGetValue("teamId", out var teamId) ?
                WireParser.UiId(teamId, $"{label}.teamId") : null,
            Name = WireParser.String(WireParser.Required(fields, "name", label), $"{label}.name"),
            Members = ParseArray(WireParser.Required(fields, "members", label),
                $"{label}.members", ParseStudent),
            Color = fields.TryGetValue("color", out var color) ?
                WireParser.SafeInteger(color, $"{label}.color") : null,
            Extra = WireParser.Extras(properties, TeamKeys, label),
        };
    }

    private static GameWire.Clock ParseClock(JsonElement value, string label)
    {
        var properties = WireParser.Object(value, label);
        var fields = Known(properties, ClockKeys);
        return new GameWire.Clock
        {
            Seconds = WireParser.SafeInteger(WireParser.Required(fields, "seconds", label),
                $"{label}.seconds"),
            Left = WireParser.SafeInteger(WireParser.Required(fields, "left", label),
                $"{label}.left"),
            Ends = WireParser.SafeInteger(WireParser.Required(fields, "ends", label),
                $"{label}.ends"),
            Extra = WireParser.Extras(properties, ClockKeys, label),
        };
    }

    private static GameWire.Fixture ParseFixture(JsonElement value, string label)
    {
        var properties = WireParser.Object(value, label);
        var fields = Known(properties, FixtureKeys);
        var scoreValue = WireParser.Required(fields, "score", label);
        if (scoreValue.ValueKind != JsonValueKind.Array || scoreValue.GetArrayLength() != 2)
        {
            WireParser.Invalid($"{label}.score must contain exactly two scores.");
        }
        var score = scoreValue.EnumerateArray()
            .Select((item, index) => WireParser.SafeInteger(item, $"{label}.score[{index}]"))
            .ToArray();
        GameWire.Team[]? teams = null;
        if (fields.TryGetValue("teams", out var teamsValue))
        {
            if (teamsValue.ValueKind != JsonValueKind.Array || teamsValue.GetArrayLength() != 2)
            {
                WireParser.Invalid($"{label}.teams must contain exactly two teams.");
            }
            var items = teamsValue.EnumerateArray().ToArray();
            teams =
            [
                ParseTeam(items[0], $"{label}.teams[0]"),
                ParseTeam(items[1], $"{label}.teams[1]"),
            ];
        }
        return new GameWire.Fixture
        {
            A = WireParser.SafeInteger(WireParser.Required(fields, "a", label), $"{label}.a"),
            B = WireParser.SafeInteger(WireParser.Required(fields, "b", label), $"{label}.b"),
            Slot = WireParser.SafeInteger(WireParser.Required(fields, "slot", label),
                $"{label}.slot", 1),
            Court = WireParser.SafeInteger(WireParser.Required(fields, "court", label),
                $"{label}.court", 1),
            Score = score,
            Clock = ParseClock(WireParser.Required(fields, "clock", label), $"{label}.clock"),
            Done = WireParser.Boolean(WireParser.Required(fields, "done", label), $"{label}.done"),
            Started = WireParser.Boolean(WireParser.Required(fields, "started", label),
                $"{label}.started"),
            ResumeOnSession = fields.TryGetValue("resumeOnSession", out var resume) ?
                WireParser.Boolean(resume, $"{label}.resumeOnSession") : null,
            Teams = teams,
            Extra = WireParser.Extras(properties, FixtureKeys, label),
        };
    }

    private static GameWire.Tournament ParseTournament(JsonElement value, string label)
    {
        var properties = WireParser.Object(value, label);
        var fields = Known(properties, TournamentKeys);
        var teams = ParseArray(WireParser.Required(fields, "teams", label), $"{label}.teams",
            ParseTeam);
        var matches = ParseArray(WireParser.Required(fields, "matches", label),
            $"{label}.matches", ParseFixture);
        var stage = WireParser.String(WireParser.Required(fields, "stage", label),
            $"{label}.stage");
        if (stage is not ("setup" or "live" or "paused" or "finished"))
        {
            WireParser.Invalid($"{label}.stage must be setup, live, paused or finished.");
        }
        Dictionary<string, long>? choices = null;
        if (fields.TryGetValue("courtChoices", out var choicesValue))
        {
            choices = new Dictionary<string, long>(StringComparer.Ordinal);
            foreach (var property in WireParser.Object(choicesValue, $"{label}.courtChoices"))
            {
                choices.Add(property.Name, WireParser.SafeInteger(property.Value,
                    $"{label}.courtChoices.{property.Name}"));
            }
        }
        return new GameWire.Tournament
        {
            Teams = teams,
            Matches = matches,
            Courts = (int)WireParser.SafeInteger(WireParser.Required(fields, "courts", label),
                $"{label}.courts", 1, 12),
            Duration = (int)WireParser.SafeInteger(WireParser.Required(fields, "duration", label),
                $"{label}.duration", 1, 240),
            Minutes = (int)WireParser.SafeInteger(WireParser.Required(fields, "minutes", label),
                $"{label}.minutes", 1, 90),
            Change = (int)WireParser.SafeInteger(WireParser.Required(fields, "change", label),
                $"{label}.change", 0, 30),
            Score = WireParser.Boolean(WireParser.Required(fields, "score", label),
                $"{label}.score"),
            Stage = stage,
            CourtChoices = choices,
            Extra = WireParser.Extras(properties, TournamentKeys, label),
        };
    }

    private static Dictionary<string, JsonElement> Known(
        IReadOnlyList<WireParser.Property> properties, IReadOnlyCollection<string> names)
    {
        var known = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        foreach (var property in properties)
        {
            if (names.Contains(property.Name, StringComparer.Ordinal))
            {
                known.Add(property.Name, property.Value);
            }
        }
        return known;
    }

    private static T[] ParseArray<T>(JsonElement value, string label,
        Func<JsonElement, string, T> parse)
    {
        if (value.ValueKind != JsonValueKind.Array)
        {
            WireParser.Invalid($"{label} must be an array.");
        }
        return value.EnumerateArray().Select((item, index) => parse(item, $"{label}[{index}]"))
            .ToArray();
    }

    private static string[] ParseUiIdArray(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.Array)
        {
            WireParser.Invalid($"{label} must be an array.");
        }
        return value.EnumerateArray()
            .Select((item, index) => WireParser.UiId(item, $"{label}[{index}]"))
            .ToArray();
    }
}
