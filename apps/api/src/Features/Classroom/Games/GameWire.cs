using System.Text.Json;
using System.Text.Json.Serialization;

namespace Klasownia.Api.Classroom;

/// <summary>Web wire shapes for the saved game record. Optional properties stay absent when omitted.</summary>
internal static class GameWire
{
    internal sealed class Game
    {
        [JsonPropertyName("header")]
        public required Header Header { get; init; }

        [JsonPropertyName("data")]
        public required Tournament Data { get; init; }

        [JsonPropertyName("roster")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public Roster? Roster { get; init; }

        [JsonPropertyName("archived")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public bool? Archived { get; init; }
    }

    internal sealed class Header
    {
        [JsonPropertyName("id")]
        public required string Id { get; init; }

        [JsonPropertyName("name")]
        public required string Name { get; init; }
    }

    internal sealed class Roster
    {
        [JsonPropertyName("classId")]
        public required string ClassId { get; init; }

        [JsonPropertyName("label")]
        public required string Label { get; init; }

        [JsonPropertyName("students")]
        public required Student[] Students { get; init; }

        [JsonPropertyName("excluded")]
        public required string[] Excluded { get; init; }

        [JsonExtensionData]
        public Dictionary<string, JsonElement>? Extra { get; set; }
    }

    internal sealed class Student
    {
        [JsonPropertyName("id")]
        public required string Id { get; init; }

        [JsonPropertyName("name")]
        public required string Name { get; init; }

        [JsonPropertyName("label")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public long? Label { get; init; }

        [JsonPropertyName("temporary")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public bool? Temporary { get; init; }

        [JsonPropertyName("absent")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public bool? Absent { get; init; }

        [JsonExtensionData]
        public Dictionary<string, JsonElement>? Extra { get; set; }
    }

    internal sealed class Team
    {
        [JsonPropertyName("teamId")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public string? TeamId { get; init; }

        [JsonPropertyName("name")]
        public required string Name { get; init; }

        [JsonPropertyName("members")]
        public required Student[] Members { get; init; }

        [JsonPropertyName("color")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public long? Color { get; init; }

        [JsonExtensionData]
        public Dictionary<string, JsonElement>? Extra { get; set; }
    }

    internal sealed class Clock
    {
        [JsonPropertyName("seconds")]
        public required long Seconds { get; init; }

        [JsonPropertyName("left")]
        public required long Left { get; init; }

        [JsonPropertyName("ends")]
        public required long Ends { get; init; }

        [JsonExtensionData]
        public Dictionary<string, JsonElement>? Extra { get; set; }
    }

    internal sealed class Fixture
    {
        [JsonPropertyName("a")]
        public required long A { get; init; }

        [JsonPropertyName("b")]
        public required long B { get; init; }

        [JsonPropertyName("slot")]
        public required long Slot { get; init; }

        [JsonPropertyName("court")]
        public required long Court { get; init; }

        [JsonPropertyName("score")]
        public required long[] Score { get; init; }

        [JsonPropertyName("clock")]
        public required Clock Clock { get; init; }

        [JsonPropertyName("done")]
        public required bool Done { get; init; }

        [JsonPropertyName("started")]
        public required bool Started { get; init; }

        [JsonPropertyName("resumeOnSession")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public bool? ResumeOnSession { get; init; }

        [JsonPropertyName("teams")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public Team[]? Teams { get; init; }

        [JsonExtensionData]
        public Dictionary<string, JsonElement>? Extra { get; set; }
    }

    internal sealed class Tournament
    {
        [JsonPropertyName("teams")]
        public required Team[] Teams { get; init; }

        [JsonPropertyName("matches")]
        public required Fixture[] Matches { get; init; }

        [JsonPropertyName("courts")]
        public required int Courts { get; init; }

        [JsonPropertyName("duration")]
        public required int Duration { get; init; }

        [JsonPropertyName("minutes")]
        public required int Minutes { get; init; }

        [JsonPropertyName("change")]
        public required int Change { get; init; }

        [JsonPropertyName("score")]
        public required bool Score { get; init; }

        [JsonPropertyName("stage")]
        public required string Stage { get; init; }

        [JsonPropertyName("courtChoices")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public Dictionary<string, long>? CourtChoices { get; init; }

        [JsonExtensionData]
        public Dictionary<string, JsonElement>? Extra { get; set; }
    }
}
