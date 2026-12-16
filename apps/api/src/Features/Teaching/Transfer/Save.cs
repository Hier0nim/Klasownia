using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Klasownia.Api.Sync;

namespace Klasownia.Api.Teaching.Transfer;

/// <summary>Values from workspace-schema.ts. These are transfer types, not EF rows.</summary>
internal static class Save
{
    internal static readonly JsonSerializerOptions Json = new(SyncCommand.Json)
    {
        MaxDepth = 72,
        Converters = { new JsonStringEnumConverter<LessonTool>(JsonNamingPolicy.CamelCase, false) },
    };

    internal abstract record Extensible
    {
        [JsonExtensionData]
        public Dictionary<string, JsonElement>? Extra { get; init; }
    }

    internal sealed record Index(string[] Classes, string[] Machines,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] string? ActiveId,
        Dictionary<string, Roster> Sources, Dictionary<string, Library>? Activities = null,
        string[]? LockerSessions = null, string? TeamDestination = null);
    internal sealed record Library(string Active, string[] Saved);
    internal sealed record Class(string Id, string Name, Student[] Students, bool? Archived = null) : Extensible;
    internal sealed record Student(string Id, string Name, bool? Temporary = null, bool? Absent = null) : Extensible;
    internal sealed record Attendance(bool? Temporary = null, bool? Absent = null, bool Ambiguous = false);
    internal sealed record Roster(string ClassId, string Label, Student[] Students, string[] Excluded) : Extensible;
    internal sealed record Activity<T>(string Id, string Name, T Data, Roster? Roster = null, bool? Archived = null) : Extensible;
    internal sealed record Draw(string Mode, string[] Drawn, string[] Queue, string Current, string[] Served) : Extensible;
    internal sealed record Groups(string Mode, int Count, int Size, Side[] Teams, string[] Locked) : Extensible;
    internal sealed record Side(string Name, Student[] Members, long? Color = null) : Extensible;
    internal sealed record Game(Side[] Teams, Fixture[] Matches, int Courts, int Duration, int Minutes,
        int Change, bool Score, string Stage, Dictionary<string, int>? CourtChoices = null) : Extensible;
    internal sealed record Fixture(int A, int B, long Slot, int Court, long[] Score, Clock Clock, bool Done,
        bool Started, bool? ResumeOnSession = null, Side[]? Teams = null) : Extensible;
    internal sealed record Clock(long Seconds, long Left, long Ends) : Extensible;
    internal sealed record Timer(string Mode, int Work, int WorkSeconds, int Rest, int RestSeconds, int Rounds,
        int Round, string Phase, Clock Clock, bool? Sound = null, bool? Finished = null) : Extensible;
    internal sealed record Cabinet(string Id, string Name, int Color, Work[] Tasks,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] Round? Round, bool? Demo = null) : Extensible;
    internal sealed record Work(string Id, string Title, string Url) : Extensible;
    internal sealed record Round(long Number, Box[] Boxes) : Extensible;
    internal sealed record Box(string Id, string TaskId, bool Opened) : Extensible;
    internal sealed record Turns(string RoundId, string RosterKey, Student[] Students, string Mode, string[] Drawn,
        string[] Queue, string Current, string[] Served, string? RosterLabel = null, Student[]? Roster = null,
        Student[]? Guests = null) : Extensible;

    internal static T Decode<T>(ReadOnlyMemory<byte> bytes)
    {
        using var source = JsonDocument.Parse(bytes, new JsonDocumentOptions { AllowDuplicateProperties = false });
        try
        {
            Require(source.RootElement.ValueKind == JsonValueKind.Object && SyncCommand.SafeValue(source.RootElement) &&
                !source.RootElement.TryGetProperty("theme", out _) && !source.RootElement.TryGetProperty("preferences", out _));
        }
        catch (InvalidOperationException error)
        {
            // JsonElement.GetString rejects malformed UTF-16 escapes.
            throw new JsonException("Invalid teaching data.", error);
        }
        var value = source.Deserialize<T>(Json) ?? throw new JsonException();
        // Missing optional members and explicit null are distinct in browser saves.
        Require(JsonElement.DeepEquals(source.RootElement, JsonSerializer.SerializeToElement(value, Json)));
        return value;
    }

    internal static void Require(bool valid)
    {
        if (!valid)
        {
            throw new JsonException("Invalid teaching data.");
        }
    }

    internal static void CheckIds(Guid[] ids, int count) =>
        Require(ids.Length == count && !ids.Contains(Guid.Empty) && ids.Distinct().Count() == count);

    internal static void Id(string? id) => Require(id is { Length: > 0 and <= 128 });
    internal static void Counter(long value) => Require(value is >= 0 and <= SyncCommand.MaxCounter);
    internal static void Check(Clock clock)
    {
        Counter(clock.Seconds);
        Counter(clock.Left);
        Counter(clock.Ends);
    }

    internal static void Check(Draw draw)
    {
        Require(draw.Mode is "single" or "queue");
        foreach (var id in draw.Queue.Concat(draw.Drawn).Concat(draw.Served))
        {
            Id(id);
        }
    }

    internal static void Check(Student student) => Id(student?.Id);

    internal static void Check(Timer timer)
    {
        Require(timer.Mode is "single" or "interval" && timer.Phase is "work" or "rest" &&
            timer.Work is >= 0 and <= 120 && timer.Rest is >= 0 and <= 60 && timer.WorkSeconds is >= 0 and < 60 &&
            timer.RestSeconds is >= 0 and < 60 && timer.Rounds is >= 1 and <= 30 && timer.Round >= 1 && timer.Round <= timer.Rounds);
        Check(timer.Clock);
    }

    internal static void Check(Work task)
    {
        if (task is null)
        {
            throw new JsonException();
        }
        Id(task.Id);
        // A version 40 QR code at error correction level M holds at most 2331 byte-mode bytes.
        Require(task.Title.Length <= 100 && task.Url.Length <= 1800 && Encoding.UTF8.GetByteCount(task.Url) <= 2331 &&
            Uri.TryCreate(task.Url, UriKind.Absolute, out var url)
            && url.Scheme is "http" or "https" && url.UserInfo.Length == 0 && url.Host.Length != 0);
    }

    internal static void Check(Side side)
    {
        if (side is null)
        {
            throw new JsonException();
        }
        Counter(side.Color ?? 0);
        foreach (var member in side.Members)
        {
            Check(member);
        }
    }

    internal static void Check(Game game)
    {
        Require(game.Courts is >= 1 and <= 12 && game.Duration is >= 1 and <= 240 && game.Minutes is >= 1 and <= 90 &&
            game.Change is >= 0 and <= 30 && game.Stage is "setup" or "live" or "paused" or "finished");
        var courts = new HashSet<int>();
        var busy = new HashSet<int>();
        foreach (var m in game.Matches)
        {
            if (m is null)
            {
                throw new JsonException();
            }
            Require(m.A >= 0 && m.B >= 0 && m.A != m.B && m.A < game.Teams.Length && m.B < game.Teams.Length &&
                m.Slot >= 1 && m.Court >= 1 && m.Court <= game.Courts && m.Score.Length == 2 && m.Teams is null or { Length: 2 });
            Counter(m.Slot);
            Counter(m.Score[0]);
            Counter(m.Score[1]);
            Check(m.Clock);
            if (!m.Done && m.Started)
            {
                Require(m.Court <= game.Teams.Length / 2 && courts.Add(m.Court) && busy.Add(m.A) && busy.Add(m.B));
            }
            if (!m.Done && !m.Started)
            {
                Require(m.ResumeOnSession != true && m.Clock.Ends == 0 && m.Clock.Left == m.Clock.Seconds && m.Score.All(s => s == 0));
            }
            foreach (var side in m.Teams ?? [])
            {
                Check(side);
            }
        }
    }
}
