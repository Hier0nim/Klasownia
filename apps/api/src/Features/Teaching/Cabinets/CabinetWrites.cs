using Klasownia.Api.Teaching.Transfer;
using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Teaching.TeachingWrite;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Cabinets;

internal static class CabinetWrites
{
    internal sealed record CreateSet(Guid SetId, Cabinet Set, CabinetImport.SetIds Ids);
    internal sealed record DeleteSet(Guid SetId, long? LayoutRevision = null);
    internal sealed record RenameTask(Guid SetId, Guid TaskId, string Title);
    internal sealed record OpenBox(Guid SetId, Guid RoundId, Guid BoxId);
    internal sealed record ChooseSet(Guid SetId);
    internal sealed record NextTurn(Guid SetId, Guid RoundId, Draw Progress);
    internal sealed record Assignment(Guid BoxId, Guid TaskId, string SourceId);
    internal sealed record Shuffle(Guid SetId, Guid RoundId, Assignment[] Boxes, Guid? PreviousRoundId = null);

    internal static async Task CreateSetAsync(TeachingWrite write, CreateSet input, CancellationToken token)
    {
        Require(input.SetId != Guid.Empty && input.Set.Extra?.ContainsKey("theme") != true &&
            input.Set.Extra?.ContainsKey("preferences") != true);
        var sets = write.Db.TaskSets.Where(s => s.WorkspaceId == write.WorkspaceId);
        Match(write.ExpectedRevision == 0 && !await sets.AnyAsync(s => s.RowId == input.SetId, token));
        var live = await sets.Where(s => s.Audit.DeletedUtc == null).ToListAsync(token);
        Match(live.Count < 30 && live.All(s => write.Keys.For(s).Read("source-id", s.SourceIdCipher!) != input.Set.Id));
        var next = checked((live.Max(s => s.Position) ?? -1) + 1);
        var rows = new ImportRows(write.Db, write.WorkspaceId, write.Keys, write.Stamp);
        new CabinetImport(rows).ImportSet(input.Set, next, input.SetId, input.Ids);
        if (live.Count == 0)
        {
            var layout = Live(await write.Db.TeachingLayouts.FindAsync([write.WorkspaceId], token));
            Match(layout.Revision <= write.BaseCursor);
            layout.ActiveSetId = input.SetId;
            write.Change(layout);
        }
    }

    internal static async Task DeleteSetAsync(TeachingWrite write, DeleteSet input, CancellationToken token)
    {
        var set = Live(await write.Db.TaskSets.FindAsync([write.WorkspaceId, input.SetId], token), write.ExpectedRevision);
        Match(set.Revision <= write.BaseCursor);
        var layout = Live(await write.Db.TeachingLayouts.FindAsync([write.WorkspaceId], token));
        if (layout.ActiveSetId == set.RowId)
        {
            Match(layout.Revision == input.LayoutRevision);
            var next = await write.Db.TaskSets
                .Where(s => s.WorkspaceId == write.WorkspaceId && s.RowId != input.SetId && s.Audit.DeletedUtc == null)
                .OrderBy(s => s.Position).Select(s => (Guid?)s.RowId).FirstOrDefaultAsync(token);
            layout.ActiveSetId = next;
            write.Change(layout);
        }
        var fields = write.Keys.For(set);
        _ = fields.Read("source-id", set.SourceIdCipher!);
        _ = fields.Read("name", set.NameCipher!);
        _ = fields.Extras(set.ExtensionsCipher);
        var rounds = await write.Db.CabinetRounds
            .Where(r => r.WorkspaceId == write.WorkspaceId && r.SetId == input.SetId).ToListAsync(token);
        Match(rounds.All(r => r.Revision <= write.BaseCursor));
        if (rounds.SingleOrDefault(r => r.Audit.DeletedUtc == null) is { } current)
        {
            await RetireRoundAsync(write, current, token);
        }
        var tasks = await write.Db.CabinetTasks
            .Where(t => t.WorkspaceId == write.WorkspaceId && t.SetId == input.SetId).ToListAsync(token);
        Match(tasks.All(t => t.Revision <= write.BaseCursor));
        foreach (var task in tasks.Where(t => t.Audit.DeletedUtc == null))
        {
            var cells = write.Keys.For(task);
            _ = cells.Read("source-id", task.SourceIdCipher!);
            _ = cells.Read("title", task.TitleCipher!);
            _ = cells.Read("url", task.UrlCipher!);
            _ = cells.Extras(task.ExtensionsCipher);
            task.Position = null;
            task.TitleCipher = task.SourceIdCipher = task.UrlCipher = task.ExtensionsCipher = null;
            write.Remove(task);
        }
        set.Position = set.Color = null;
        set.Demo = null;
        set.SourceIdCipher = set.NameCipher = set.ExtensionsCipher = null;
        write.Remove(set);
    }

    internal static async Task RenameTaskAsync(TeachingWrite write, RenameTask input, CancellationToken token)
    {
        Require(input.Title.Length <= 100);
        Live(await write.Db.TaskSets.FindAsync([write.WorkspaceId, input.SetId], token));
        var task = Live(await write.Db.CabinetTasks
            .FindAsync([write.WorkspaceId, input.SetId, input.TaskId], token), write.ExpectedRevision);
        task.TitleCipher = write.ReplaceText(task, "title", task.TitleCipher, input.Title);
    }

    internal static async Task ChooseSetAsync(TeachingWrite write, ChooseSet input, CancellationToken token)
    {
        var layout = Live(await write.Db.TeachingLayouts.FindAsync([write.WorkspaceId], token), write.ExpectedRevision);
        var next = Live(await write.Db.TaskSets.FindAsync([write.WorkspaceId, input.SetId], token));
        layout.ActiveSetId = next.RowId;
        write.Change(layout);
    }

    internal static async Task OpenBoxAsync(TeachingWrite write, OpenBox input, CancellationToken token)
    {
        Live(await write.Db.TaskSets.FindAsync([write.WorkspaceId, input.SetId], token));
        Live(await write.Db.CabinetRounds.FindAsync([write.WorkspaceId, input.SetId, input.RoundId], token));
        var box = Live(await write.Db.CabinetBoxes
            .FindAsync([write.WorkspaceId, input.SetId, input.RoundId, input.BoxId], token), write.ExpectedRevision);
        Match(await write.Db.CabinetTasks
            .AnyAsync(t => t.WorkspaceId == write.WorkspaceId && t.SetId == input.SetId && t.RowId == box.TaskId &&
            t.Audit.DeletedUtc == null, token));
        var cells = write.Keys.For(box);
        Match(!cells.Open<bool>("opened", box.OpenedCipher!));
        write.Change(box);
        box.OpenedCipher = cells.Seal("opened", true);
    }

    internal static async Task TurnAsync(TeachingWrite write, NextTurn input, CancellationToken token)
    {
        Check(input.Progress);
        Require(input.Progress.Extra is null);
        Live(await write.Db.TaskSets.FindAsync([write.WorkspaceId, input.SetId], token));
        Live(await write.Db.CabinetRounds.FindAsync([write.WorkspaceId, input.SetId, input.RoundId], token));
        var row = Live(await write.Db.TurnSessions
            .FindAsync([write.WorkspaceId, input.SetId, input.RoundId], token), write.ExpectedRevision);
        var cells = write.Keys.For(row);
        _ = cells.Open<Draw>("progress", row.ProgressCipher!);
        write.Change(row);
        row.ProgressCipher = cells.Seal("progress", input.Progress);
    }

    internal static async Task ShuffleAsync(TeachingWrite write, Shuffle input, CancellationToken token)
    {
        Require(input.RoundId != Guid.Empty && input.Boxes.Length is >= 1 and <= 24 &&
            input.Boxes.All(b => b is not null && b.BoxId != Guid.Empty) &&
            input.Boxes.DistinctBy(b => b.BoxId).Count() == input.Boxes.Length &&
            input.Boxes.DistinctBy(b => b.SourceId).Count() == input.Boxes.Length);
        Live(await write.Db.TaskSets.FindAsync([write.WorkspaceId, input.SetId], token));
        var rounds = write.Db.CabinetRounds.Where(r => r.WorkspaceId == write.WorkspaceId && r.SetId == input.SetId);
        Match(!await rounds.AnyAsync(r => r.RowId == input.RoundId, token));
        var current = await rounds.SingleOrDefaultAsync(r => r.Audit.DeletedUtc == null, token);
        Match(current?.RowId == input.PreviousRoundId && (current?.Revision ?? 0) == write.ExpectedRevision);
        var tasks = await write.Db.CabinetTasks
            .Where(t => t.WorkspaceId == write.WorkspaceId && t.SetId == input.SetId && t.Audit.DeletedUtc == null)
            .Select(t => t.RowId).ToHashSetAsync(token);
        Match(tasks.Count == input.Boxes.Length);
        var number = (current?.Number ?? 0) + 1;
        Counter(number);
        if (current is not null)
        {
            await RetireRoundAsync(write, current, token);
            // Release the unique live-round slot. The outer transaction still owns every change.
            await write.Db.SaveChangesAsync(token);
        }
        var round = new CabinetRound
        {
            WorkspaceId = write.WorkspaceId,
            SetId = input.SetId,
            RowId = input.RoundId,
            Number = number,
            Revision = write.Stamp.Revision,
            Audit = write.Stamp.Created,
        };
        write.Db.CabinetRounds.Add(round);
        for (var i = 0; i < input.Boxes.Length; i++)
        {
            var assignment = input.Boxes[i];
            Id(assignment.SourceId);
            Match(tasks.Remove(assignment.TaskId));
            var box = new CabinetBox
            {
                WorkspaceId = write.WorkspaceId,
                SetId = input.SetId,
                RoundId = input.RoundId,
                RowId = assignment.BoxId,
                TaskId = assignment.TaskId,
                Position = i,
                Revision = write.Stamp.Revision,
                Audit = write.Stamp.Created,
            };
            var cells = write.Keys.For(box);
            box.SourceIdCipher = cells.Protect("source-id", assignment.SourceId);
            box.OpenedCipher = cells.Seal("opened", false);
            write.Db.CabinetBoxes.Add(box);
        }
    }

    private static async Task RetireRoundAsync(TeachingWrite write, CabinetRound round, CancellationToken token)
    {
        Match(round.Revision <= write.BaseCursor);
        var setId = round.SetId;
        var roundId = round.RowId;
        var boxes = await write.Db.CabinetBoxes
            .Where(b => b.WorkspaceId == write.WorkspaceId && b.SetId == setId && b.RoundId == roundId &&
            b.Audit.DeletedUtc == null).ToListAsync(token);
        foreach (var box in boxes)
        {
            Match(box.Revision <= write.BaseCursor);
            var cells = write.Keys.For(box);
            _ = cells.Read("source-id", box.SourceIdCipher!);
            _ = cells.Open<bool>("opened", box.OpenedCipher!);
            _ = cells.Extras(box.ExtensionsCipher);
            box.Position = null;
            box.TaskId = null;
            box.SourceIdCipher = box.OpenedCipher = box.ExtensionsCipher = null;
            write.Remove(box);
        }
        var turns = await write.Db.TurnSessions.FindAsync([write.WorkspaceId, setId, roundId], token);
        if (turns is not null && turns.Audit.DeletedUtc is null)
        {
            Match(turns.Revision <= write.BaseCursor);
            var fields = write.Keys.For(turns);
            _ = fields.Open<Draw>("progress", turns.ProgressCipher!);
            _ = fields.Read("roster-key", turns.RosterKeyCipher!);
            _ = fields.Optional("roster-label", turns.RosterLabelCipher);
            _ = fields.Extras(turns.ExtensionsCipher);
            var participants = await write.Db.TurnParticipants.Where(p => p.WorkspaceId == write.WorkspaceId && p.SetId == setId &&
                p.RoundId == roundId && p.Audit.DeletedUtc == null).ToListAsync(token);
            foreach (var row in participants)
            {
                Match(row.Revision <= write.BaseCursor);
                _ = TeachingSnapshot.ReadStudent(write.Keys.For(row), row.SourceIdCipher, row.NameCipher,
                    row.AttendanceCipher, row.ExtensionsCipher);
                row.Position = row.ListKind = null;
                row.SourceIdCipher = row.NameCipher = row.AttendanceCipher = row.ExtensionsCipher = null;
                write.Remove(row);
            }
            turns.Position = null;
            turns.FirstBoxId = null;
            turns.HasRoster = turns.HasGuests = false;
            turns.ProgressCipher = turns.RosterKeyCipher = turns.RosterLabelCipher = turns.ExtensionsCipher = null;
            write.Remove(turns);
        }
        _ = write.Keys.For(round).Extras(round.ExtensionsCipher);
        round.Number = null;
        round.ExtensionsCipher = null;
        write.Remove(round);
    }
}
