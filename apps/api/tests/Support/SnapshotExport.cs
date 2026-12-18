using System.Globalization;
using System.Text.Json;
using Klasownia.Api.Teaching;
using Klasownia.Api.Teaching.Transfer;
using Extras = System.Collections.Generic.Dictionary<string, System.Text.Json.JsonElement>;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Tests.Support;

internal static class SnapshotExport
{
    /// <summary>Reassemble v1 values from authenticated rows. Only valid on a complete snapshot.</summary>
    internal static IEnumerable<(string Key, JsonElement Value)> Export(this TeachingSnapshot snapshot)
    {
        var layout = snapshot.Layouts.Single().Value!;
        var pupils = snapshot.Pupils.ToLookup(p => p.Key.ClassId);
        foreach (var row in snapshot.Classes)
        {
            var parent = row.Value!;
            var students = pupils[row.Key].Select(p => p.Value!).Select(p =>
                new Student(p.SourceId, p.Name, p.Temporary, p.Absent) { Extra = Extra(p.Extensions) }).ToArray();
            yield return ("class:" + parent.SourceId, Element(new Save.Class(parent.SourceId, parent.Name, students, parent.Archived)
            { Extra = Extra(parent.Extensions) }));
        }
        var sources = new Dictionary<string, Roster>();
        var libraries = layout.HasActivities ? new Dictionary<string, Library>() : null;
        foreach (var selection in snapshot.Selections)
        {
            if (selection.Value!.HasLibrary)
            {
                var items = snapshot.Lessons.Where(l => l.Key.Tool == selection.Key);
                var active = items.Single(l => l.Key.LessonId == selection.Value.LessonId);
                libraries!.Add(Name(selection.Key), new(active.Value!.Id,
                    items.Where(l => l.Key != active.Key).Select(l => l.Value!.Id).ToArray()));
            }
        }
        var participants = snapshot.Participants.ToLookup(r => (r.Key.Tool, r.Key.LessonId));
        var teams = snapshot.Teams.ToLookup(r => (r.Key.Tool, r.Key.LessonId));
        var members = snapshot.Members.ToLookup(r => (r.Key.Tool, r.Key.LessonId, r.Key.TeamId));
        var pins = snapshot.Pins.ToLookup(r => (r.Key.Tool, r.Key.LessonId));
        var draws = snapshot.Draws.ToDictionary(r => r.Key);
        var divisions = snapshot.Divisions.ToDictionary(r => r.Key);
        var schedules = snapshot.Schedules.ToDictionary(r => (r.Key.Tool, r.Key.LessonId));
        var matches = snapshot.Matches.ToLookup(r => (r.Key.Tool, r.Key.LessonId, r.Key.ScheduleId));
        var choices = snapshot.Choices.ToLookup(r => (r.Key.Tool, r.Key.LessonId, r.Key.ScheduleId));
        foreach (var lesson in snapshot.Lessons)
        {
            var header = lesson.Value!;
            var owner = (lesson.Key.Tool, lesson.Key.LessonId);
            var roster = header.Roster is null ? null : header.Roster with { Students = participants[owner].Select(p => p.Value!).ToArray() };
            if (lesson.Key.Tool == LessonTool.Source)
            {
                sources.Add(header.Id, roster!);
                continue;
            }
            var sides = teams[owner].Select(t => t.Value! with
            {
                Members = members[(owner.Tool, owner.LessonId, t.Key.RowId)].Select(m => m.Value!).ToArray(),
            }).ToArray();
            var data = lesson.Key.Tool switch
            {
                LessonTool.Losik => ActivityValue(draws[lesson.Key].Value!),
                LessonTool.Sklady => ActivityValue(divisions[lesson.Key].Value! with
                {
                    Teams = sides,
                    Locked = pins[owner].Select(p => p.Value!).ToArray(),
                }),
                LessonTool.Gramy => ActivityValue(Tournament()),
                _ => throw new JsonException(),
            };
            yield return ($"{Name(owner.Tool)}:{header.Id}", data);

            JsonElement ActivityValue<T>(T value) => Element(new Activity<T>(header.Id, header.Name!, value, roster, header.Archived)
            { Extra = header.Extensions });

            Game Tournament()
            {
                var schedule = schedules[owner];
                var key = (owner.Tool, owner.LessonId, schedule.Key.ScheduleId);
                var slots = teams[owner].ToDictionary(t => t.Key.RowId!.Value, t => t.Position!.Value);
                var indices = matches[key].ToDictionary(m => m.Key.RowId!.Value, m => m.Position!.Value);
                return schedule.Value! with
                {
                    Teams = sides,
                    Matches = matches[key].Select(m => m.Value!).Select(m => new Fixture(slots[m.TeamAId], slots[m.TeamBId],
                        m.Slot, m.Court, m.Score, m.Clock, m.Done, m.Started, m.ResumeOnSession, m.Teams)
                    { Extra = m.Extensions }).ToArray(),
                    CourtChoices = schedule.Value!.CourtChoices is null ? null : choices[key].ToDictionary(
                        c => c.Key.Court!.Value.ToString(CultureInfo.InvariantCulture), c => indices[c.Value!.Value]),
                };
            }
        }
        var sets = snapshot.Sets.ToDictionary(s => s.Key.SetId, s => s.Value!.Id);
        foreach (var row in snapshot.Sets)
        {
            var id = row.Key.SetId;
            var set = row.Value!;
            var tasks = snapshot.Tasks.Where(t => t.Key.SetId == id).ToDictionary(t => t.Key.RowId!.Value, t => t.Value!);
            var current = snapshot.Rounds.SingleOrDefault(r => r.Key.SetId == id);
            var round = current is null ? null : new Round(current.Value!.Number,
                snapshot.Boxes.Where(b => b.Key.SetId == id && b.Key.RoundId == current.Key.RoundId).Select(b => b.Value!).Select(b =>
                    new Box(b.Id, tasks[b.TaskId].Id, b.Opened) { Extra = b.Extensions }).ToArray())
            { Extra = current.Value.Extensions };
            yield return ("cabinet:" + set.Id, Element(new Cabinet(set.Id, set.Name, set.Color, tasks.Values.ToArray(), round, set.Demo)
            { Extra = set.Extensions }));
        }
        foreach (var row in snapshot.Turns)
        {
            var session = row.Value!;
            var first = snapshot.Boxes.Single(b => b.Key == (row.Key with { RowId = session.FirstBoxId }) && b.Position == 0);
            var draw = session.Progress;
            yield return ("locker:" + sets[row.Key.SetId], Element(new Save.Turns(first.Value!.Id, session.RosterKey, List(0),
                draw.Mode, draw.Drawn, draw.Queue, draw.Current, draw.Served, session.RosterLabel,
                session.HasRoster ? List(1) : null, session.HasGuests ? List(2) : null)
            { Extra = session.Extensions }));

            Student[] List(int kind) => snapshot.TurnParticipants.Where(p => p.Key.SetId == row.Key.SetId && p.Key.RoundId == row.Key.RoundId &&
                p.Value!.ListKind == kind).Select(p => p.Value!.Student).ToArray();
        }
        yield return ("timer", Element(snapshot.Timers.Single().Value!));
        yield return ("index", Element(new Save.Index(snapshot.Classes.Select(c => c.Value!.SourceId).ToArray(), snapshot.Sets.Select(s => s.Value!.Id).ToArray(),
            layout.ActiveSetId is { } activeId ? sets[activeId] : null, sources, libraries,
            layout.HasLockerSessions ? snapshot.Turns.Select(t => sets[t.Key.SetId]).ToArray() : null, layout.TeamDestination)));

        static JsonElement Element<T>(T value) => JsonSerializer.SerializeToElement(value, Json);
        static string Name(LessonTool tool) => tool.ToString().ToLowerInvariant();
        static Extras? Extra(JsonElement? value) => value?.Deserialize<Extras>(Json);
    }
}
