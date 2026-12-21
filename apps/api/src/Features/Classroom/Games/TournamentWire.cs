using System.Text.Json.Serialization;

namespace Klasownia.Api.Classroom;

internal static class TournamentWire
{
    internal sealed class Play
    {
        [JsonPropertyName("state")]
        public required string State { get; init; }
    }

    internal sealed class Schedule
    {
        [JsonPropertyName("matchIds")]
        public required string[] MatchIds { get; init; }
    }

    internal sealed class Occupancy
    {
        [JsonPropertyName("slotIndices")]
        public required long[] SlotIndices { get; init; }
    }

    internal sealed class Score
    {
        [JsonPropertyName("home")]
        public required long Home { get; init; }

        [JsonPropertyName("away")]
        public required long Away { get; init; }
    }
}
