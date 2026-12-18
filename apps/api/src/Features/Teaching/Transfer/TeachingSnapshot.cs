using Klasownia.Api.Classes;
using Microsoft.EntityFrameworkCore;
using Extras = System.Collections.Generic.Dictionary<string, System.Text.Json.JsonElement>;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Transfer;

/// <summary>One pinned snapshot. A delta projects only rows newer than the client's applied cursor.</summary>
internal sealed class TeachingSnapshot
{
    internal sealed record Change<TKey, TValue>(TKey Key, long Revision, bool Deleted, int? Position, TValue? Value);
    internal sealed record PupilKey(Guid ClassId, Guid PupilId);
    internal sealed record LessonKey(LessonTool Tool, Guid LessonId, Guid? RowId = null, Guid? TeamId = null,
        Guid? ScheduleId = null, int? Court = null);
    internal sealed record SetKey(Guid SetId, Guid? RoundId = null, Guid? RowId = null);
    internal sealed record Layout(bool HasActivities, bool HasLockerSessions, Guid? ActiveSetId, string? TeamDestination);
    internal sealed record Selection(Guid LessonId, bool HasLibrary);
    internal sealed record Header(string Id, string? Name, bool? Archived, Roster? Roster, Extras? Extensions);
    internal sealed record Match(Guid TeamAId, Guid TeamBId, long Slot, int Court, long[] Score, Clock Clock, bool Done,
        bool Started, bool? ResumeOnSession, Side[]? Teams, Extras? Extensions);
    internal sealed record SetHeader(string Id, string Name, int Color, bool? Demo, Extras? Extensions);
    internal sealed record RoundHeader(long Number, Extras? Extensions);
    internal sealed record Assignment(string Id, Guid TaskId, bool Opened, Extras? Extensions);
    internal sealed record TurnHeader(Guid FirstBoxId, string RosterKey, string? RosterLabel, bool HasRoster, bool HasGuests,
        Draw Progress, Extras? Extensions);
    internal sealed record TurnStudent(int ListKind, Student Student);

    public required Guid WorkspaceId { get; init; }
    public required long Generation { get; init; }
    public required long Cursor { get; init; }
    public List<Change<Guid, ClassRows.Parent>> Classes { get; } = [];
    public List<Change<PupilKey, ClassRows.Child>> Pupils { get; } = [];
    public List<Change<Guid, Layout>> Layouts { get; } = [];
    public List<Change<LessonTool, Selection>> Selections { get; } = [];
    public List<Change<LessonKey, Header>> Lessons { get; } = [];
    public List<Change<LessonKey, Student>> Participants { get; } = [];
    public List<Change<LessonKey, Draw>> Draws { get; } = [];
    public List<Change<LessonKey, Groups>> Divisions { get; } = [];
    public List<Change<LessonKey, Side>> Teams { get; } = [];
    public List<Change<LessonKey, Student>> Members { get; } = [];
    public List<Change<LessonKey, string>> Pins { get; } = [];
    public List<Change<LessonKey, Game>> Schedules { get; } = [];
    public List<Change<LessonKey, Match>> Matches { get; } = [];
    public List<Change<LessonKey, Guid?>> Choices { get; } = [];
    public List<Change<SetKey, SetHeader>> Sets { get; } = [];
    public List<Change<SetKey, Work>> Tasks { get; } = [];
    public List<Change<SetKey, RoundHeader>> Rounds { get; } = [];
    public List<Change<SetKey, Assignment>> Boxes { get; } = [];
    public List<Change<SetKey, TurnHeader>> Turns { get; } = [];
    public List<Change<SetKey, TurnStudent>> TurnParticipants { get; } = [];
    public List<Change<Guid, Save.Timer>> Timers { get; } = [];

    internal static async Task<TeachingSnapshot> ReadAsync(KlasowniaDbContext db, Workspace workspace, long? after,
        bool verifyOnly, CancellationToken cancellationToken)
    {
        var id = workspace.Id;
        var result = new TeachingSnapshot { WorkspaceId = id, Generation = workspace.Generation, Cursor = workspace.Cursor };
        if (workspace.Cursor == 0)
        {
            return result;
        }
        using var keys = db.ProtectRows(workspace);
        await LoadAsync(db.Classes, result.Classes, r => r.RowId, r => ClassRows.Read(r, keys), r => r.Position);
        await LoadAsync(db.ClassPupils, result.Pupils, r => new(r.ClassId, r.RowId), r => ClassRows.Read(r, keys), r => r.Position);
        await LoadAsync(db.TeachingLayouts, result.Layouts, r => id,
            r => new(r.HasActivities, r.HasLockerSessions, r.ActiveSetId, keys.For(r).Optional("team-destination", r.TeamDestinationCipher)));
        await LoadAsync(db.ToolSelections, result.Selections, r => r.Tool, r => new(r.LessonId!.Value, r.HasLibrary));
        await LoadAsync(db.Lessons, result.Lessons, r => new(r.Tool, r.RowId), r => Read(r, keys), r => r.Position);
        await LoadAsync(db.LessonParticipants, result.Participants, r => new(r.Tool, r.LessonId, r.RowId),
            r => ReadStudent(keys.For(r), r.SourceIdCipher, r.NameCipher, r.AttendanceCipher, r.ExtensionsCipher), r => r.Position);
        await LoadAsync(db.DrawStates, result.Draws, r => new(r.Tool, r.LessonId),
            r => keys.For(r).Open<Draw>("progress", r.ProgressCipher!) with { Extra = keys.For(r).Extras(r.ExtensionsCipher) });
        await LoadAsync(db.Divisions, result.Divisions, r => new(r.Tool, r.LessonId),
            r => new Groups(r.BySize!.Value ? "size" : "count", r.Count!.Value, r.Size!.Value, [], []) { Extra = keys.For(r).Extras(r.ExtensionsCipher) });
        await LoadAsync(db.Teams, result.Teams, r => new(r.Tool, r.LessonId, r.RowId),
            r => new Side(keys.For(r).Read("name", r.NameCipher!), [], r.Color) { Extra = keys.For(r).Extras(r.ExtensionsCipher) }, r => r.Position);
        await LoadAsync(db.TeamMembers, result.Members, r => new(r.Tool, r.LessonId, r.RowId, r.TeamId),
            r => ReadStudent(keys.For(r), r.SourceIdCipher, r.NameCipher, r.AttendanceCipher, r.ExtensionsCipher), r => r.Position);
        await LoadAsync(db.TeamPins, result.Pins, r => new(r.Tool, r.LessonId, r.RowId),
            r => keys.For(r).Read("source-id", r.SourceIdCipher!), r => r.Position);
        await LoadAsync(db.Schedules, result.Schedules, r => new(r.Tool, r.LessonId, ScheduleId: r.RowId),
            r => new Game([], [], r.Courts!.Value, r.Duration!.Value, r.Minutes!.Value, r.Change!.Value, r.Score!.Value,
                r.Stage!, r.HasCourtChoices ? [] : null)
            { Extra = keys.For(r).Extras(r.ExtensionsCipher) });
        await LoadAsync(db.GameMatches, result.Matches, r => new(r.Tool, r.LessonId, r.RowId, ScheduleId: r.ScheduleId),
            r => Read(r, keys), r => r.Position);
        await LoadAsync(db.CourtChoices, result.Choices, r => new(r.Tool, r.LessonId, ScheduleId: r.ScheduleId, Court: r.Court), r => r.MatchId);
        await LoadAsync(db.TaskSets, result.Sets, r => new(r.RowId), r => new(keys.For(r).Read("source-id", r.SourceIdCipher!),
            keys.For(r).Read("name", r.NameCipher!), r.Color!.Value, r.Demo, keys.For(r).Extras(r.ExtensionsCipher)), r => r.Position);
        await LoadAsync(db.CabinetTasks, result.Tasks, r => new(r.SetId, RowId: r.RowId),
            r => new Work(keys.For(r).Read("source-id", r.SourceIdCipher!), keys.For(r).Read("title", r.TitleCipher!),
                keys.For(r).Read("url", r.UrlCipher!))
            { Extra = keys.For(r).Extras(r.ExtensionsCipher) }, r => r.Position);
        await LoadAsync(db.CabinetRounds, result.Rounds, r => new(r.SetId, r.RowId), r => new(r.Number!.Value, keys.For(r).Extras(r.ExtensionsCipher)));
        await LoadAsync(db.CabinetBoxes, result.Boxes, r => new(r.SetId, r.RoundId, r.RowId),
            r => new(keys.For(r).Read("source-id", r.SourceIdCipher!), r.TaskId!.Value, keys.For(r).Open<bool>("opened", r.OpenedCipher!),
                keys.For(r).Extras(r.ExtensionsCipher)), r => r.Position);
        await LoadAsync(db.TurnSessions, result.Turns, r => new(r.SetId, r.RoundId), r => new(r.FirstBoxId!.Value,
            keys.For(r).Read("roster-key", r.RosterKeyCipher!), keys.For(r).Optional("roster-label", r.RosterLabelCipher),
            r.HasRoster, r.HasGuests, keys.For(r).Open<Draw>("progress", r.ProgressCipher!), keys.For(r).Extras(r.ExtensionsCipher)), r => r.Position);
        await LoadAsync(db.TurnParticipants, result.TurnParticipants, r => new(r.SetId, r.RoundId, r.RowId),
            r => new(r.ListKind!.Value, ReadStudent(keys.For(r), r.SourceIdCipher, r.NameCipher, r.AttendanceCipher, r.ExtensionsCipher)), r => r.Position);
        await LoadAsync(db.LessonTimers, result.Timers, r => id, r => Read(r, keys));
        return result;

        async Task LoadAsync<T, TKey, TValue>(DbSet<T> table, List<Change<TKey, TValue>> output,
            Func<T, TKey> key, Func<T, TValue> project, Func<T, int?>? position = null) where T : class, ITeachingRow
        {
            var query = table.AsNoTracking().Where(r => r.WorkspaceId == id);
            query = after is null ? query.Where(r => r.Audit.DeletedUtc == null) : query.Where(r => r.Revision > after);
            await foreach (var row in query.AsAsyncEnumerable().WithCancellation(cancellationToken))
            {
                var deleted = row.Audit.DeletedUtc.HasValue;
                // Restore authenticates each row through the same projection without keeping its plaintext.
                var value = deleted ? default : project(row);
                if (!verifyOnly)
                {
                    output.Add(new(key(row), row.Revision, deleted, position?.Invoke(row), value));
                }
            }
            if (position is not null)
            {
                output.Sort((a, b) => Nullable.Compare(a.Position, b.Position));
            }
        }
    }

    internal static Header Read(Lesson row, RowProtector keys)
    {
        var cells = keys.For(row);
        var roster = row.ClassSourceCipher is null ? null : new Roster(cells.Read("class-source", row.ClassSourceCipher),
            cells.Read("label", row.LabelCipher!), [], cells.Open<string[]>("excluded", row.ExcludedCipher!))
        { Extra = cells.Extras(row.RosterExtensionsCipher, "roster-extensions") };
        return new(cells.Read("source-id", row.SourceIdCipher!), cells.Optional("name", row.NameCipher), row.Archived,
            roster, cells.Extras(row.ExtensionsCipher));
    }

    internal static Student ReadStudent(RowProtector.Cells cells, byte[]? id, byte[]? name, byte[]? attendance, byte[]? extra)
    {
        var flags = cells.Open<Attendance>("attendance", attendance!);
        return new Student(cells.Read("source-id", id!), cells.Read("name", name!), flags.Temporary, flags.Absent) { Extra = cells.Extras(extra) };
    }

    internal static Match Read(GameMatch row, RowProtector keys)
    {
        var cells = keys.For(row);
        return new(row.TeamAId!.Value, row.TeamBId!.Value, row.Slot!.Value, row.Court!.Value,
            cells.Open<long[]>("score", row.ScoreCipher!), new Clock(row.Seconds!.Value, row.Left!.Value, row.Ends!.Value)
            { Extra = cells.Extras(row.ClockExtensionsCipher, "clock-extensions") }, row.Done!.Value, row.Started!.Value,
            row.ResumeOnSession, row.LineupCipher is null ? null : cells.Open<Side[]>("lineup", row.LineupCipher), cells.Extras(row.ExtensionsCipher));
    }

    internal static Save.Timer Read(LessonTimer row, RowProtector keys)
    {
        var cells = keys.For(row);
        return new Save.Timer(row.Interval!.Value ? "interval" : "single", row.Work!.Value, row.WorkSeconds!.Value,
            row.Rest!.Value, row.RestSeconds!.Value, row.Rounds!.Value, row.Round!.Value, row.RestPhase!.Value ? "rest" : "work",
            new Clock(row.Seconds!.Value, row.Left!.Value, row.Ends!.Value) { Extra = cells.Extras(row.ClockExtensionsCipher, "clock-extensions") },
            row.Sound, row.Finished)
        { Extra = cells.Extras(row.ExtensionsCipher) };
    }
}
