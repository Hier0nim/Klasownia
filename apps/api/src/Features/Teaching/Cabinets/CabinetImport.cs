using Klasownia.Api.Teaching.Transfer;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Cabinets;

internal sealed class CabinetImport(ImportRows rows)
{
    /// <summary>Technical IDs in task and box order. Supply a round ID only with a round.</summary>
    internal sealed record SetIds(Guid[] Tasks, Guid? RoundId = null, Guid[]? Boxes = null);

    internal (Guid SetId, Guid? RoundId, Guid? FirstBoxId, string? FirstSourceId) ImportSet(
        Cabinet input, int position, Guid? setId = null, SetIds? children = null)
    {
        Id(input.Id);
        Require(!string.IsNullOrWhiteSpace(input.Name) && input.Name.Length <= 45 && input.Color is >= 0 and < 5 && input.Tasks.Length <= 24);
        if (children is not null)
        {
            CheckIds(children.Tasks, input.Tasks.Length);
            Require(children.RoundId != Guid.Empty && children.RoundId.HasValue == (input.Round is not null));
            CheckIds(children.Boxes ?? [], input.Round?.Boxes.Length ?? 0);
        }
        var set = new TaskSet
        {
            WorkspaceId = rows.WorkspaceId,
            RowId = setId ?? Guid.NewGuid(),
            Position = position,
            Color = input.Color,
            Demo = input.Demo,
        };
        var fields = rows.Keys.For(set);
        set.NameCipher = fields.Protect("name", input.Name);
        set.SourceIdCipher = fields.Protect("source-id", input.Id);
        set.ExtensionsCipher = fields.Extras(input);
        rows.Add(set);
        var tasks = new Dictionary<string, Guid>();
        for (var i = 0; i < input.Tasks.Length; i++)
        {
            var task = input.Tasks[i];
            Check(task);
            var row = rows.Add(new CabinetTask
            {
                WorkspaceId = rows.WorkspaceId,
                SetId = set.RowId,
                RowId = children?.Tasks[i] ?? Guid.NewGuid(),
                Position = i,
            });
            Require(tasks.TryAdd(task.Id, row.RowId));
            var cells = rows.Keys.For(row);
            row.SourceIdCipher = cells.Protect("source-id", task.Id);
            row.TitleCipher = cells.Protect("title", task.Title);
            row.UrlCipher = cells.Protect("url", task.Url);
            row.ExtensionsCipher = cells.Extras(task);
        }
        if (input.Round is not { } round)
        {
            return (set.RowId, null, null, null);
        }
        Require(round.Number > 0 && round.Boxes.Length == tasks.Count && tasks.Count > 0);
        Counter(round.Number);
        var owner = new CabinetRound
        {
            WorkspaceId = rows.WorkspaceId,
            SetId = set.RowId,
            RowId = children?.RoundId ?? Guid.NewGuid(),
            Number = round.Number,
        };
        owner.ExtensionsCipher = rows.Keys.For(owner).Extras(round);
        var ids = new HashSet<string>();
        Guid? first = null;
        for (var i = 0; i < round.Boxes.Length; i++)
        {
            var box = round.Boxes[i] ?? throw new System.Text.Json.JsonException();
            Id(box.Id);
            Require(ids.Add(box.Id));
            Require(tasks.Remove(box.TaskId, out var taskId));
            var row = rows.Add(new CabinetBox
            {
                WorkspaceId = rows.WorkspaceId,
                SetId = set.RowId,
                RoundId = owner.RowId,
                RowId = children?.Boxes![i] ?? Guid.NewGuid(),
                TaskId = taskId,
                Position = i,
            });
            var cells = rows.Keys.For(row);
            row.SourceIdCipher = cells.Protect("source-id", box.Id);
            row.OpenedCipher = cells.Seal("opened", box.Opened);
            row.ExtensionsCipher = cells.Extras(box);
            first ??= row.RowId;
        }
        rows.Add(owner);
        return (set.RowId, owner.RowId, first, round.Boxes[0].Id);
    }

    internal void ImportTurns(Guid setId, Guid roundId, Guid firstBoxId, Turns input, int position)
    {
        var draw = new Draw(input.Mode, input.Drawn, input.Queue, input.Current, input.Served);
        Check(draw);
        var session = new TurnSession
        {
            WorkspaceId = rows.WorkspaceId,
            SetId = setId,
            RoundId = roundId,
            FirstBoxId = firstBoxId,
            Position = position,
            HasRoster = input.Roster is not null,
            HasGuests = input.Guests is not null,
        };
        var fields = rows.Keys.For(session);
        session.RosterKeyCipher = fields.Protect("roster-key", input.RosterKey);
        session.RosterLabelCipher = fields.Optional("roster-label", input.RosterLabel);
        session.ProgressCipher = fields.Seal("progress", draw);
        session.ExtensionsCipher = fields.Extras(input);
        var lists = new[] { input.Students, input.Roster ?? [], input.Guests ?? [] };
        for (var kind = 0; kind < lists.Length; kind++)
        {
            for (var i = 0; i < lists[kind].Length; i++)
            {
                var student = lists[kind][i];
                var row = rows.Add(new TurnParticipant
                {
                    WorkspaceId = rows.WorkspaceId,
                    SetId = setId,
                    RoundId = roundId,
                    RowId = Guid.NewGuid(),
                    ListKind = kind,
                    Position = i,
                });
                (row.SourceIdCipher, row.NameCipher, row.AttendanceCipher, row.ExtensionsCipher) =
                    ImportRows.StudentCells(student, rows.Keys.For(row));
            }
        }
        rows.Add(session);
    }
}
