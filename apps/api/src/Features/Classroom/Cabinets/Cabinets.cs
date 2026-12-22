using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

/// <summary>Typed relational storage and web validation for cabinet and timer records.</summary>
internal sealed class Cabinets(KlasowniaDbContext db, RowProtector protector)
{
    private sealed record PendingChange(
        Target Target,
        bool Remove,
        ParsedCabinet? Cabinet,
        ParsedTimer? Timer);

    internal static void Configure(ModelBuilder modelBuilder) => CabinetsModel.Configure(modelBuilder);

    internal async Task ApplyAsync(Edit edit, CancellationToken cancellationToken)
    {
        var pending = new List<PendingChange>();
        foreach (var pair in edit.Changes)
        {
            if (pair.Key.Kind is not ("cabinet" or "timer"))
            {
                continue;
            }
            var target = pair.Key;
            var mutation = pair.Value;
            _ = CabinetValues.ValidateTarget(target);
            if (target.Kind == "timer")
            {
                if (mutation.Value is null)
                {
                    throw CabinetValues.Invalid(
                        "The workspace timer slot is a durable record and cannot be removed.");
                }
                if (!edit.Replacing && mutation.Expected == "absent")
                {
                    throw CabinetValues.Invalid(
                        "The workspace timer slot is initialized only by storage opening.");
                }
                pending.Add(new PendingChange(target, false, null,
                    CabinetValues.ParseTimer(mutation.Value.Value, "timer")));
                continue;
            }
            if (mutation.Value is null)
            {
                pending.Add(new PendingChange(target, true, null, null));
                continue;
            }
            pending.Add(new PendingChange(target, false,
                CabinetValues.ParseCabinet(mutation.Value.Value, target.Id, "cabinet"), null));
        }
        foreach (var change in pending)
        {
            if (change.Target.Kind == "timer")
            {
                await ApplyTimerAsync(edit.WorkspaceId, change.Timer!, cancellationToken);
            }
            else if (change.Remove)
            {
                await RemoveCabinetAsync(edit.WorkspaceId, change.Target.Id, cancellationToken);
            }
            else
            {
                await ApplyCabinetAsync(edit.WorkspaceId, change.Target.Id, change.Cabinet!, cancellationToken);
            }
        }
    }

    private async Task ApplyCabinetAsync(Guid workspaceId, string cabinetId, ParsedCabinet value,
        CancellationToken cancellationToken)
    {
        // Replacing the root removes the entire previous child graph through cascading keys.
        await db.Set<CabinetRecordRow>()
            .Where(item => item.WorkspaceId == workspaceId && item.CabinetId == cabinetId)
            .ExecuteDeleteAsync(cancellationToken);
        db.Set<CabinetRecordRow>().Add(new CabinetRecordRow
        {
            WorkspaceId = workspaceId,
            CabinetId = cabinetId,
            NameCipher = protector.For(CabinetScopes.Cabinet(cabinetId)).Protect("name", value.Name),
            Color = value.Color,
            Demo = value.Demo,
        });

        for (var i = 0; i < value.Tasks.Count; i++)
        {
            var taskValue = value.Tasks[i];
            var cells = protector.For(CabinetScopes.Task(cabinetId, taskValue.Id));
            db.Set<CabinetTaskRow>().Add(new CabinetTaskRow
            {
                WorkspaceId = workspaceId,
                CabinetId = cabinetId,
                TaskId = taskValue.Id,
                Position = i,
                TitleCipher = cells.Protect("title", taskValue.Title),
                UrlCipher = cells.Protect("url", taskValue.Url),
            });
        }
        if (value.Round is { } round)
        {
            db.Set<CabinetRoundRow>().Add(new CabinetRoundRow
            {
                WorkspaceId = workspaceId,
                CabinetId = cabinetId,
                Number = round.Number,
            });
            for (var i = 0; i < round.Boxes.Count; i++)
            {
                var box = round.Boxes[i];
                db.Set<CabinetBoxRow>().Add(new CabinetBoxRow
                {
                    WorkspaceId = workspaceId,
                    CabinetId = cabinetId,
                    BoxId = box.Id,
                    TaskId = box.TaskId,
                    Position = i,
                    Opened = box.Opened,
                });
            }
        }
        if (value.Session is { } session)
        {
            AddSession(workspaceId, cabinetId, session);
        }
    }

    private void AddSession(Guid workspaceId, string cabinetId, ParsedCabinetSession session)
    {
        var cells = protector.For(CabinetScopes.Session(cabinetId));
        db.Set<CabinetSessionRow>().Add(new CabinetSessionRow
        {
            WorkspaceId = workspaceId,
            CabinetId = cabinetId,
            RoundId = session.RoundId,
            Mode = session.Mode,
            RosterKeyCipher = cells.Protect("rosterKey", session.RosterKey),
            RosterLabelCipher = cells.Optional("rosterLabel", session.RosterLabel),
            CurrentCipher = cells.Protect("current", session.Current),
            HasRoster = session.Roster is not null,
            HasGuests = session.Guests is not null,
            ExtrasCipher = session.ExtrasJson is null ? null : cells.Protect("extras", session.ExtrasJson),
        });
        AddEntries(workspaceId, cabinetId, 0, session.Drawn);
        AddEntries(workspaceId, cabinetId, 1, session.Queue);
        AddEntries(workspaceId, cabinetId, 2, session.Served);
        AddStudents(workspaceId, cabinetId, 0, session.Students);
        if (session.Roster is not null)
        {
            AddStudents(workspaceId, cabinetId, 1, session.Roster);
        }
        if (session.Guests is not null)
        {
            AddStudents(workspaceId, cabinetId, 2, session.Guests);
        }
    }

    private void AddEntries(Guid workspaceId, string cabinetId, int kind, IReadOnlyList<string> values)
    {
        for (var i = 0; i < values.Count; i++)
        {
            var rowId = Guid.NewGuid();
            db.Set<CabinetSessionEntryRow>().Add(new CabinetSessionEntryRow
            {
                WorkspaceId = workspaceId,
                CabinetId = cabinetId,
                RowId = rowId,
                Kind = kind,
                Position = i,
                ValueCipher = protector.For(CabinetScopes.SessionEntry(cabinetId, rowId))
                    .Protect("value", values[i]),
            });
        }
    }

    private void AddStudents(Guid workspaceId, string cabinetId, int listKind,
        IReadOnlyList<ParsedCabinetStudent> students)
    {
        for (var i = 0; i < students.Count; i++)
        {
            var value = students[i];
            var rowId = Guid.NewGuid();
            var cells = protector.For(CabinetScopes.SessionStudent(cabinetId, rowId));
            db.Set<CabinetSessionStudentRow>().Add(new CabinetSessionStudentRow
            {
                WorkspaceId = workspaceId,
                CabinetId = cabinetId,
                RowId = rowId,
                ListKind = listKind,
                Position = i,
                IdCipher = cells.Protect("id", value.Id),
                NameCipher = cells.Protect("name", value.Name),
                Label = value.Label,
                Temporary = value.Temporary,
                Absent = value.Absent,
                ExtrasCipher = value.ExtrasJson is null ? null : cells.Protect("extras", value.ExtrasJson),
            });
        }
    }

    private async Task ApplyTimerAsync(Guid workspaceId, ParsedTimer value, CancellationToken cancellationToken)
    {
        var timers = db.Set<CabinetTimerRow>();
        var row = await timers.FirstOrDefaultAsync(item => item.WorkspaceId == workspaceId, cancellationToken);
        if (row is null)
        {
            row = new CabinetTimerRow { WorkspaceId = workspaceId };
            timers.Add(row);
        }
        row.Status = value.Status;
        row.Mode = value.Mode;
        row.WorkMs = value.WorkMs;
        row.RestMs = value.RestMs;
        row.Count = value.Count;
        row.Sound = value.Sound;
        row.Phase = value.Phase;
        row.Round = value.Round;
        row.DeadlineMs = value.DeadlineMs;
        row.RemainingMs = value.RemainingMs;
    }

    private async Task RemoveCabinetAsync(Guid workspaceId, string cabinetId,
        CancellationToken cancellationToken)
    {
        await db.Set<CabinetRecordRow>()
            .Where(item => item.WorkspaceId == workspaceId && item.CabinetId == cabinetId)
            .ExecuteDeleteAsync(cancellationToken);
    }

    internal async Task<Dictionary<Target, object>> ReadAsync(Guid workspaceId, IReadOnlySet<Target> targets,
        CancellationToken cancellationToken)
    {
        var result = new Dictionary<Target, object>();
        var requestedCabinet = new Dictionary<string, Target>(StringComparer.Ordinal);
        Target? timerTarget = null;
        foreach (var target in targets)
        {
            if (target.Kind == "cabinet" && target.Child.Length == 0 && target.Id.Length is > 0 and <= 128)
            {
                requestedCabinet[target.Id] = target;
            }
            else if (target.Kind == "timer" && target.Id.Length == 0 && target.Child.Length == 0)
            {
                timerTarget ??= target;
            }
        }
        if (requestedCabinet.Count > 0)
        {
            var ids = requestedCabinet.Keys.ToArray();
            var useFilter = ids.Length <= 400;
            var idSet = requestedCabinet.Keys.ToHashSet(StringComparer.Ordinal);
            var cabinetsQuery = db.Set<CabinetRecordRow>().AsNoTracking()
                .Where(item => item.WorkspaceId == workspaceId);
            if (useFilter)
            {
                cabinetsQuery = cabinetsQuery.Where(item => ids.Contains(item.CabinetId));
            }
            var cabinets = await cabinetsQuery.ToListAsync(cancellationToken);
            var tasks = await ChildRows<CabinetTaskRow>(workspaceId, ids, useFilter, cancellationToken);
            var rounds = await ChildRows<CabinetRoundRow>(workspaceId, ids, useFilter, cancellationToken);
            var boxes = await ChildRows<CabinetBoxRow>(workspaceId, ids, useFilter, cancellationToken);
            var sessions = await ChildRows<CabinetSessionRow>(workspaceId, ids, useFilter, cancellationToken);
            var entries = await ChildRows<CabinetSessionEntryRow>(workspaceId, ids, useFilter, cancellationToken);
            var students = await ChildRows<CabinetSessionStudentRow>(workspaceId, ids, useFilter, cancellationToken);
            var tasksByCabinet = tasks.OrderBy(item => item.Position)
                .ToLookup(item => item.CabinetId, StringComparer.Ordinal);
            var boxesByCabinet = boxes.OrderBy(item => item.Position)
                .ToLookup(item => item.CabinetId, StringComparer.Ordinal);
            var roundsByCabinet = rounds.ToDictionary(item => item.CabinetId, StringComparer.Ordinal);
            var sessionsByCabinet = sessions.ToDictionary(item => item.CabinetId, StringComparer.Ordinal);
            var entriesByCabinet = entries.OrderBy(item => item.Kind).ThenBy(item => item.Position)
                .ToLookup(item => item.CabinetId, StringComparer.Ordinal);
            var studentsByCabinet = students.OrderBy(item => item.ListKind).ThenBy(item => item.Position)
                .ToLookup(item => item.CabinetId, StringComparer.Ordinal);
            foreach (var row in cabinets)
            {
                if (!idSet.Contains(row.CabinetId) || !requestedCabinet.TryGetValue(row.CabinetId, out var target))
                {
                    continue;
                }
                roundsByCabinet.TryGetValue(row.CabinetId, out var round);
                sessionsByCabinet.TryGetValue(row.CabinetId, out var session);
                result[target] = CabinetWire.BuildCabinet(row,
                    tasksByCabinet[row.CabinetId].ToList(),
                    round,
                    boxesByCabinet[row.CabinetId].ToList(),
                    session,
                    entriesByCabinet[row.CabinetId].ToList(),
                    studentsByCabinet[row.CabinetId].ToList(),
                    protector);
            }
        }
        if (timerTarget is not null)
        {
            var row = await db.Set<CabinetTimerRow>().AsNoTracking()
                .FirstOrDefaultAsync(item => item.WorkspaceId == workspaceId, cancellationToken);
            if (row is not null)
            {
                result[timerTarget] = CabinetWire.BuildTimer(row);
            }
        }
        return result;
    }

    private async Task<List<T>> ChildRows<T>(Guid workspaceId, string[] ids, bool useFilter,
        CancellationToken cancellationToken) where T : class, ICabinetChildRow
    {
        var query = db.Set<T>().AsNoTracking().Where(item => item.WorkspaceId == workspaceId);
        if (useFilter)
        {
            query = query.Where(item => ids.Contains(item.CabinetId));
        }
        return await query.ToListAsync(cancellationToken);
    }

    internal async Task ClearAsync(Guid workspaceId, CancellationToken cancellationToken)
    {
        await db.Set<CabinetRecordRow>().Where(item => item.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<CabinetTimerRow>().Where(item => item.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
    }
}
