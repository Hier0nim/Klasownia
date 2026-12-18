using System.Text.Json;
using Klasownia.Api.Classes;
using Klasownia.Api.Sync.Transfer;
using Klasownia.Api.Teaching.Cabinets;
using Klasownia.Api.Teaching.Lessons;
using Klasownia.Api.Teaching.Timer;
using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Transfer;

/// <summary>Validate and split offline saves into typed rows under the caller's write lock.</summary>
internal sealed class TeachingImport(KlasowniaDbContext db, Guid workspaceId, RowProtector protector)
{
    private static readonly (LessonTool Tool, string Key)[] Tools =
        [(LessonTool.Losik, "losik"), (LessonTool.Sklady, "sklady"), (LessonTool.Gramy, "gramy")];

    internal async Task InstallAsync(FullSet.DocumentSet documents, WriteStamp stamp,
        CancellationToken cancellationToken)
    {
        var rows = new ImportRows(db, workspaceId, protector, stamp);
        var lessons = new LessonImport(rows);
        var cabinets = new CabinetImport(rows);
        // Each splitDocuments entry must have exactly one owner in the offline index.
        var remaining = documents.Select(d => d.Key).ToHashSet(StringComparer.Ordinal);
        byte[] Take(string key)
        {
            Require(remaining.Remove(key));
            return documents[key].Contents;
        }

        var index = Decode<Save.Index>(Take("index"));
        Require(index.Machines.Length <= 30 && (index.ActiveId is null || index.Machines.Contains(index.ActiveId)) &&
            index.TeamDestination is not { Length: 0 or > 128 } &&
            index.Sources.All(s => s.Value is not null && !Tools.Any(t => t.Key == s.Key)) &&
            (index.Activities is null || index.Activities.All(a => a.Value is not null && Tools.Any(t => t.Key == a.Key))));
        var layout = new TeachingLayout
        {
            WorkspaceId = workspaceId,
            HasActivities = index.Activities is not null,
            HasLockerSessions = index.LockerSessions is not null,
        };
        layout.TeamDestinationCipher = protector.For(layout).Optional("team-destination", index.TeamDestination);
        for (var i = 0; i < index.Classes.Length; i++)
        {
            var key = "class:" + index.Classes[i];
            var input = Decode<Save.Class>(Take(key));
            Id(input.Id);
            Require(input.Id == index.Classes[i]);
            var parent = TeachingClass.Create(workspaceId, Guid.NewGuid(), i, input.Archived, input.Name, input.Id,
                input.Extra is null ? null : JsonSerializer.Serialize(input.Extra, Json), protector, stamp);
            db.Classes.Add(parent);
            for (var j = 0; j < input.Students.Length; j++)
            {
                var student = input.Students[j];
                Check(student);
                var metadata = ClassRows.Metadata(student.Temporary, student.Absent,
                    student.Extra is null ? null : JsonSerializer.SerializeToElement(student.Extra, Json));
                db.ClassPupils.Add(ClassPupil.Create(parent, Guid.NewGuid(), j, student.Name, student.Id, metadata, protector, stamp));
            }
            await FlushAsync();
        }
        foreach (var (tool, name) in Tools)
        {
            var library = index.Activities?.GetValueOrDefault(name);
            var selection = new ToolSelection { WorkspaceId = workspaceId, Tool = tool, HasLibrary = library is not null };
            var saved = library?.Saved ?? [];
            for (var i = 0; i <= saved.Length; i++)
            {
                var active = i == saved.Length;
                var id = active ? library?.Active ?? "initial" : saved[i];
                var key = $"{name}:{id}";
                var lesson = lessons.ImportLesson(tool, Take(key), active ? null : i, id, library is null);
                if (active)
                {
                    selection.LessonId = lesson.RowId;
                }
                await FlushAsync();
            }
            rows.Add(selection);
        }
        var position = 0;
        foreach (var (name, roster) in index.Sources)
        {
            var source = new Lesson { WorkspaceId = workspaceId, Tool = LessonTool.Source, RowId = Guid.NewGuid(), Position = position++ };
            source.SourceIdCipher = protector.For(source).Protect("source-id", name);
            lessons.ImportRoster(source, roster);
            rows.Add(source);
        }
        var sets = new Dictionary<string, (Guid SetId, Guid? RoundId, Guid? FirstBoxId, string? FirstSourceId)>();
        for (var i = 0; i < index.Machines.Length; i++)
        {
            var id = index.Machines[i];
            var key = "cabinet:" + id;
            var cabinet = Decode<Cabinet>(Take(key));
            Require(cabinet.Id == id);
            var result = cabinets.ImportSet(cabinet, i);
            sets.Add(id, result);
            if (id == index.ActiveId)
            {
                layout.ActiveSetId = result.SetId;
            }
            await FlushAsync();
        }
        var sessions = index.LockerSessions ?? [];
        for (var i = 0; i < sessions.Length; i++)
        {
            var id = sessions[i] ?? throw new JsonException();
            Require(id is not ("constructor" or "prototype" or "__proto__"));
            var key = "locker:" + id;
            var turns = Decode<Turns>(Take(key));
            Require(sets.TryGetValue(id, out var set) && set.FirstSourceId == turns.RoundId);
            cabinets.ImportTurns(set.SetId, set.RoundId!.Value, set.FirstBoxId!.Value, turns, i);
            await FlushAsync();
        }
        rows.Add(layout);
        var timer = Decode<Save.Timer>(Take("timer"));
        Require(remaining.Count == 0);
        Check(timer);
        var row = rows.Add(new LessonTimer { WorkspaceId = workspaceId });
        TimerRows.WriteTimer(row, timer, protector);
        await FlushAsync();

        async Task FlushAsync()
        {
            await db.SaveChangesAsync(cancellationToken);
            db.ChangeTracker.Clear();
        }
    }

    /// <summary>Only a generation change permits discarding old row keys. Authenticate before replacing any data.</summary>
    internal static async Task ClearAsync(KlasowniaDbContext db, Workspace workspace, CancellationToken cancellationToken)
    {
        _ = await TeachingSnapshot.ReadAsync(db, workspace, null, verifyOnly: true, cancellationToken);
        var id = workspace.Id;
        await db.TeachingLayouts.Where(r => r.WorkspaceId == id).ExecuteDeleteAsync(cancellationToken);
        await db.ToolSelections.Where(r => r.WorkspaceId == id).ExecuteDeleteAsync(cancellationToken);
        await db.CourtChoices.Where(r => r.WorkspaceId == id).ExecuteDeleteAsync(cancellationToken);
        await db.Lessons.Where(r => r.WorkspaceId == id).ExecuteDeleteAsync(cancellationToken);
        await db.TaskSets.Where(r => r.WorkspaceId == id).ExecuteDeleteAsync(cancellationToken);
        await db.LessonTimers.Where(r => r.WorkspaceId == id).ExecuteDeleteAsync(cancellationToken);
        await db.Classes.Where(r => r.WorkspaceId == id).ExecuteDeleteAsync(cancellationToken);
    }
}
