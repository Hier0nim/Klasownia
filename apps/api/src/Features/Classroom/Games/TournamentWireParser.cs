using System.Text.Json;

namespace Klasownia.Api.Classroom;

/// <summary>Decode play, schedule, occupancy and score values from their closed web shapes.</summary>
internal static class TournamentWireParser
{
    private const int MaxListLength = 1000;
    private const long MaxCount = 1_000_000;

    internal static TournamentWire.Play ParsePlay(JsonElement value, string label)
    {
        var fields = WireParser.Closed(value, label, "state");
        var state = WireParser.String(WireParser.Required(fields, "state", label),
            $"{label}.state");
        if (state is not ("open" or "started" or "completed"))
        {
            WireParser.Invalid($"{label}.state must be \"open\", \"started\" or \"completed\".");
        }
        return new TournamentWire.Play { State = state };
    }

    internal static TournamentWire.Schedule ParseSchedule(JsonElement value, string label)
    {
        var fields = WireParser.Closed(value, label, "matchIds");
        var matchIds = WireParser.Required(fields, "matchIds", label);
        if (matchIds.ValueKind != JsonValueKind.Array ||
            matchIds.GetArrayLength() > MaxListLength)
        {
            WireParser.Invalid($"{label}.matchIds must be an array of at most {MaxListLength} UUIDs.");
        }
        return new TournamentWire.Schedule
        {
            MatchIds = matchIds.EnumerateArray()
                .Select((item, index) => WireParser.Uuid(item, $"{label}.matchIds[{index}]"))
                .ToArray(),
        };
    }

    internal static TournamentWire.Occupancy ParseOccupancy(JsonElement value, string label)
    {
        var fields = WireParser.Closed(value, label, "slotIndices");
        var slotIndices = WireParser.Required(fields, "slotIndices", label);
        if (slotIndices.ValueKind != JsonValueKind.Array ||
            slotIndices.GetArrayLength() > MaxListLength)
        {
            WireParser.Invalid(
                $"{label}.slotIndices must be an array of at most {MaxListLength} slot indices.");
        }
        return new TournamentWire.Occupancy
        {
            SlotIndices = slotIndices.EnumerateArray()
                .Select((item, index) => WireParser.SafeInteger(item,
                    $"{label}.slotIndices[{index}]", 0, MaxCount))
                .ToArray(),
        };
    }

    internal static TournamentWire.Score ParseScore(JsonElement value, string label)
    {
        var fields = WireParser.Closed(value, label, "home", "away");
        return new TournamentWire.Score
        {
            Home = WireParser.SafeInteger(WireParser.Required(fields, "home", label),
                $"{label}.home", 0, MaxCount),
            Away = WireParser.SafeInteger(WireParser.Required(fields, "away", label),
                $"{label}.away", 0, MaxCount),
        };
    }

    internal static bool ValidOccupancy(IReadOnlyList<long> indices) =>
        indices.Count >= 2 && indices.Distinct().Count() == indices.Count;
}
