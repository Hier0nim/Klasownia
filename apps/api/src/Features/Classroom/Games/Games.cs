using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

/// <summary>Typed persistence and validation for Gramy game and tournament record kinds.</summary>
internal sealed class Games(KlasowniaDbContext db, RowProtector protector)
{
    private static readonly HashSet<string> OwnKinds = new(StringComparer.Ordinal)
    {
        "game", "play", "schedule", "occupancy", "score",
    };

    private sealed record Change(Target Target, Mutation Mutation, bool Remove, object? Value);
    private sealed record GameBundle(GameRow Row, List<GameTeamRow> Teams,
        List<GameMatchRow> Matches, List<GameCourtChoiceRow> Choices);

    internal static void Configure(ModelBuilder modelBuilder) => GamesModel.Configure(modelBuilder);

    internal async Task ApplyAsync(Edit edit, CancellationToken cancellationToken)
    {
        var own = new List<Change>();
        foreach (var pair in edit.Changes)
        {
            if (!OwnKinds.Contains(pair.Key.Kind))
            {
                continue;
            }
            ValidateTarget(pair.Key);
            var mutation = pair.Value;
            var remove = mutation.Value is null ||
                mutation.Value.Value.ValueKind == JsonValueKind.Null;
            object? value = null;
            if (!remove)
            {
                value = ParseValue(pair.Key, mutation.Value!.Value);
            }
            else if (pair.Key.Kind != "game")
            {
                WireParser.Invalid(
                    $"Removed target {pair.Key.Kind} is a durable slot or retained record and cannot be removed; clear it with a typed value.");
            }
            own.Add(new Change(pair.Key, mutation, remove, value));
        }
        if (own.Count == 0)
        {
            return;
        }
        var accessible = new HashSet<Target>();
        foreach (var target in edit.Guarded)
        {
            if (!OwnKinds.Contains(target.Kind))
            {
                continue;
            }
            ValidateTarget(target);
            accessible.Add(target);
        }
        foreach (var change in own)
        {
            accessible.Add(change.Target);
        }
        var tournamentTargets = accessible.Where(target => target.Kind != "game").ToHashSet();
        var currentTournament = await LoadTournamentValuesAsync(edit.WorkspaceId, tournamentTargets,
            cancellationToken);
        var changes = own.ToDictionary(change => change.Target,
            change => change.Remove ? null : change.Value);
        var mutations = own.ToDictionary(change => change.Target, change => change.Mutation);
        new TournamentDomain(mutations, changes, currentTournament, accessible).Validate();

        var gameIds = own.Where(change => change.Target.Kind == "game")
            .Select(change => change.Target.Id).Distinct(StringComparer.Ordinal).ToArray();
        var drafts = own.Select(change => change.Value).OfType<GameWire.Game>()
            .Select(GameRow.DraftGroup).OfType<Guid>().ToArray();
        if (drafts.Length != drafts.Distinct().Count())
        {
            throw new InvalidEditException();
        }
        if (drafts.Length > 0 && await db.Set<GameRow>().AnyAsync(row =>
            row.WorkspaceId == edit.WorkspaceId && row.DraftGroupId.HasValue &&
            drafts.Contains(row.DraftGroupId.Value) && !gameIds.Contains(row.GameId), cancellationToken))
        {
            throw new StaleEditException();
        }
        var bundles = gameIds.Length == 0 ? new Dictionary<string, GameBundle>(StringComparer.Ordinal) :
            await LoadGameBundlesAsync(edit.WorkspaceId, gameIds, true, cancellationToken);
        foreach (var change in own)
        {
            if (change.Target.Kind != "game" || change.Remove)
            {
                continue;
            }
            var next = (GameWire.Game)change.Value!;
            if (!bundles.TryGetValue(change.Target.Id, out var existing))
            {
                continue;
            }
            var previous = GamesProjection.ReadGame(existing.Row, existing.Teams,
                existing.Matches, existing.Choices, protector);
            if (previous.Data.Stage is "live" or "paused")
            {
                ValidateSchedule(previous.Data, next.Data);
            }
            if (previous.Data.Stage == "finished" &&
                !GamesProjection.SameValue(previous.Data, next.Data))
            {
                WireParser.Invalid("Completed game results are immutable.");
            }
        }
        foreach (var change in own)
        {
            if (change.Target.Kind == "game")
            {
                ApplyGame(change, bundles, edit);
            }
        }
        await ApplyTournamentsAsync(own, edit.WorkspaceId, cancellationToken);
    }

    private static void ValidateSchedule(GameWire.Tournament previous, GameWire.Tournament next)
    {
        if (next.Stage == "setup" || previous.Matches.Length != next.Matches.Length ||
            !previous.Teams.Select(t => t.TeamId).SequenceEqual(next.Teams.Select(t => t.TeamId)))
        {
            WireParser.Invalid("Team positions and fixtures are fixed once play begins.");
        }
        for (var i = 0; i < previous.Matches.Length; i++)
        {
            var before = previous.Matches[i];
            var after = next.Matches[i];
            // A court is chosen at kickoff. Completed scores can still be corrected.
            if (before.A != after.A || before.B != after.B || before.Slot != after.Slot ||
                ((before.Started || before.Done) && before.Court != after.Court) ||
                (before.Started && !after.Started) ||
                (before.Done && (!after.Done || before.Started != after.Started ||
                    !GamesProjection.SameValue(before.Clock, after.Clock) ||
                    (before.Teams is not null && !GamesProjection.SameValue(before.Teams, after.Teams)))))
            {
                WireParser.Invalid("The fixture no longer matches the saved schedule.");
            }
        }
    }

    internal async Task<Dictionary<Target, object>> ReadAsync(Guid workspaceId,
        IReadOnlySet<Target> targets, CancellationToken cancellationToken)
    {
        var result = new Dictionary<Target, object>();
        var games = new List<Target>();
        var tournaments = new HashSet<Target>();
        foreach (var target in targets)
        {
            if (!OwnKinds.Contains(target.Kind))
            {
                continue;
            }
            ValidateTarget(target);
            if (target.Kind == "game")
            {
                games.Add(target);
            }
            else
            {
                tournaments.Add(target);
            }
        }
        if (games.Count > 0)
        {
            var ids = games.Select(target => target.Id).Distinct(StringComparer.Ordinal).ToArray();
            var bundles = await LoadGameBundlesAsync(workspaceId, ids, false, cancellationToken);
            foreach (var target in games)
            {
                if (bundles.TryGetValue(target.Id, out var bundle))
                {
                    result.Add(target, GamesProjection.ReadGame(bundle.Row, bundle.Teams,
                        bundle.Matches, bundle.Choices, protector));
                }
            }
        }
        if (tournaments.Count > 0)
        {
            var values = await LoadTournamentValuesAsync(workspaceId, tournaments,
                cancellationToken);
            foreach (var (target, value) in values)
            {
                if (value is not null)
                {
                    result.Add(target, value);
                }
            }
        }
        return result;
    }

    internal async Task ClearAsync(Guid workspaceId, CancellationToken cancellationToken)
    {
        await db.Set<GameCourtChoiceRow>().Where(row => row.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<GameTeamRow>().Where(row => row.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<GameMatchRow>().Where(row => row.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<ScheduleMatchRow>().Where(row => row.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<OccupancySlotRow>().Where(row => row.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<ScheduleRow>().Where(row => row.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<OccupancyRow>().Where(row => row.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<ScoreRow>().Where(row => row.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<PlayRow>().Where(row => row.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<GameRow>().Where(row => row.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
    }

    private void ApplyGame(Change change, Dictionary<string, GameBundle> bundles, Edit edit)
    {
        var gameId = change.Target.Id;
        if (change.Remove)
        {
            if (bundles.Remove(gameId, out var removed))
            {
                db.Set<GameCourtChoiceRow>().RemoveRange(removed.Choices);
                db.Set<GameTeamRow>().RemoveRange(removed.Teams);
                db.Set<GameMatchRow>().RemoveRange(removed.Matches);
                db.Set<GameRow>().Remove(removed.Row);
            }
            return;
        }
        var value = (GameWire.Game)change.Value!;
        if (bundles.TryGetValue(gameId, out var bundle))
        {
            bundle.Row.Update(value, protector);
            SyncTeams(bundle.Teams, edit.WorkspaceId, gameId, value.Data.Teams);
            SyncMatches(bundle.Matches, edit.WorkspaceId, gameId, value.Data.Matches,
                edit.BatchId);
            SyncChoices(bundle.Choices, edit.WorkspaceId, gameId, value.Data.CourtChoices);
            return;
        }
        var row = GameRow.Create(edit.WorkspaceId, gameId, value, protector);
        db.Set<GameRow>().Add(row);
        var teams = new List<GameTeamRow>();
        var matches = new List<GameMatchRow>();
        var choices = new List<GameCourtChoiceRow>();
        SyncTeams(teams, edit.WorkspaceId, gameId, value.Data.Teams);
        SyncMatches(matches, edit.WorkspaceId, gameId, value.Data.Matches, edit.BatchId);
        SyncChoices(choices, edit.WorkspaceId, gameId, value.Data.CourtChoices);
        bundles[gameId] = new GameBundle(row, teams, matches, choices);
    }

    private void SyncTeams(List<GameTeamRow> existing, Guid workspaceId, string gameId,
        GameWire.Team[] values)
    {
        var byPosition = existing.ToDictionary(row => row.Position);
        var kept = new List<GameTeamRow>(values.Length);
        for (var position = 0; position < values.Length; position++)
        {
            if (byPosition.TryGetValue(position, out var row))
            {
                row.Update(values[position], protector);
                kept.Add(row);
            }
            else
            {
                var created = GameTeamRow.Create(workspaceId, gameId, position, values[position],
                    protector);
                db.Set<GameTeamRow>().Add(created);
                kept.Add(created);
            }
        }
        foreach (var row in existing.Where(row => row.Position >= values.Length))
        {
            db.Set<GameTeamRow>().Remove(row);
        }
        existing.Clear();
        existing.AddRange(kept.OrderBy(row => row.Position));
    }

    private void SyncMatches(List<GameMatchRow> existing, Guid workspaceId, string gameId,
        GameWire.Fixture[] values, Guid batchId)
    {
        var byPosition = existing.ToDictionary(row => row.Position);
        var kept = new List<GameMatchRow>(values.Length);
        for (var position = 0; position < values.Length; position++)
        {
            if (byPosition.TryGetValue(position, out var row))
            {
                var previous = GamesProjection.ReadMatch(row, protector);
                var revision = GamesProjection.SameValue(previous, values[position]) ?
                    row.Revision : batchId;
                row.Update(values[position], revision, protector);
                kept.Add(row);
            }
            else
            {
                var created = GameMatchRow.Create(workspaceId, gameId, position, values[position],
                    batchId, protector);
                db.Set<GameMatchRow>().Add(created);
                kept.Add(created);
            }
        }
        foreach (var row in existing.Where(row => row.Position >= values.Length))
        {
            db.Set<GameMatchRow>().Remove(row);
        }
        existing.Clear();
        existing.AddRange(kept.OrderBy(row => row.Position));
    }

    private void SyncChoices(List<GameCourtChoiceRow> existing, Guid workspaceId, string gameId,
        IReadOnlyDictionary<string, long>? values)
    {
        var entries = values?.ToArray() ?? [];
        var byPosition = existing.ToDictionary(row => row.Position);
        var kept = new List<GameCourtChoiceRow>(entries.Length);
        for (var position = 0; position < entries.Length; position++)
        {
            var (key, index) = entries[position];
            if (byPosition.TryGetValue(position, out var row))
            {
                row.Update(key, index);
                kept.Add(row);
            }
            else
            {
                var created = GameCourtChoiceRow.Create(workspaceId, gameId, position, key, index);
                db.Set<GameCourtChoiceRow>().Add(created);
                kept.Add(created);
            }
        }
        foreach (var row in existing.Where(row => row.Position >= entries.Length))
        {
            db.Set<GameCourtChoiceRow>().Remove(row);
        }
        existing.Clear();
        existing.AddRange(kept.OrderBy(row => row.Position));
    }

    private async Task ApplyTournamentsAsync(IReadOnlyList<Change> own, Guid workspaceId,
        CancellationToken cancellationToken)
    {
        var tournamentChanges = own.Where(change => change.Target.Kind != "game").ToList();
        if (tournamentChanges.Count == 0)
        {
            return;
        }
        var ids = tournamentChanges.Select(change => change.Target.Id)
            .Distinct(StringComparer.Ordinal).ToArray();
        var plays = (await db.Set<PlayRow>()
            .Where(row => row.WorkspaceId == workspaceId && ids.Contains(row.TournamentId))
            .ToListAsync(cancellationToken)).ToDictionary(row => row.TournamentId,
                StringComparer.Ordinal);
        var schedules = (await db.Set<ScheduleRow>()
            .Where(row => row.WorkspaceId == workspaceId && ids.Contains(row.TournamentId))
            .ToListAsync(cancellationToken)).ToDictionary(row => row.TournamentId,
                StringComparer.Ordinal);
        var scheduleMatches = (await db.Set<ScheduleMatchRow>()
            .Where(row => row.WorkspaceId == workspaceId && ids.Contains(row.TournamentId))
            .ToListAsync(cancellationToken)).GroupBy(row => row.TournamentId, StringComparer.Ordinal)
            .ToDictionary(group => group.Key, group => group.ToList(), StringComparer.Ordinal);
        var occupancies = (await db.Set<OccupancyRow>()
            .Where(row => row.WorkspaceId == workspaceId && ids.Contains(row.TournamentId))
            .ToListAsync(cancellationToken)).ToDictionary(row => row.TournamentId,
                StringComparer.Ordinal);
        var occupancySlots = (await db.Set<OccupancySlotRow>()
            .Where(row => row.WorkspaceId == workspaceId && ids.Contains(row.TournamentId))
            .ToListAsync(cancellationToken)).GroupBy(row => row.TournamentId,
                StringComparer.Ordinal)
            .ToDictionary(group => group.Key, group => group.ToList(), StringComparer.Ordinal);
        var scores = (await db.Set<ScoreRow>()
            .Where(row => row.WorkspaceId == workspaceId && ids.Contains(row.TournamentId))
            .ToListAsync(cancellationToken))
            .ToDictionary(row => (row.TournamentId, row.MatchId));

        foreach (var change in tournamentChanges.Where(change => change.Target.Kind == "play"))
        {
            var value = (TournamentWire.Play)change.Value!;
            if (plays.TryGetValue(change.Target.Id, out var row))
            {
                row.Update(value);
            }
            else
            {
                var created = PlayRow.Create(workspaceId, change.Target.Id, value);
                db.Set<PlayRow>().Add(created);
                plays.Add(change.Target.Id, created);
            }
        }
        foreach (var change in tournamentChanges.Where(change => change.Target.Kind == "schedule"))
        {
            var id = change.Target.Id;
            if (!schedules.TryGetValue(id, out var row))
            {
                row = ScheduleRow.Create(workspaceId, id);
                db.Set<ScheduleRow>().Add(row);
                schedules.Add(id, row);
                scheduleMatches[id] = [];
            }
            if (!scheduleMatches.TryGetValue(id, out var children))
            {
                children = [];
                scheduleMatches.Add(id, children);
            }
            SyncScheduleMatches(children, workspaceId, id,
                ((TournamentWire.Schedule)change.Value!).MatchIds);
        }
        foreach (var change in tournamentChanges.Where(change => change.Target.Kind == "occupancy"))
        {
            var id = change.Target.Id;
            if (!occupancies.TryGetValue(id, out var row))
            {
                row = OccupancyRow.Create(workspaceId, id);
                db.Set<OccupancyRow>().Add(row);
                occupancies.Add(id, row);
                occupancySlots[id] = [];
            }
            if (!occupancySlots.TryGetValue(id, out var children))
            {
                children = [];
                occupancySlots.Add(id, children);
            }
            SyncOccupancySlots(children, workspaceId, id,
                ((TournamentWire.Occupancy)change.Value!).SlotIndices);
        }
        foreach (var change in tournamentChanges.Where(change => change.Target.Kind == "score"))
        {
            var id = change.Target.Id;
            var matchId = change.Target.Child;
            var value = (TournamentWire.Score)change.Value!;
            if (scores.TryGetValue((id, matchId), out var row))
            {
                row.Update(value);
            }
            else
            {
                var created = ScoreRow.Create(workspaceId, id, matchId, value);
                db.Set<ScoreRow>().Add(created);
                scores.Add((id, matchId), created);
            }
        }
    }

    private void SyncScheduleMatches(List<ScheduleMatchRow> existing, Guid workspaceId,
        string tournamentId, string[] matchIds)
    {
        var byPosition = existing.ToDictionary(row => row.Position);
        var kept = new List<ScheduleMatchRow>(matchIds.Length);
        for (var position = 0; position < matchIds.Length; position++)
        {
            if (byPosition.TryGetValue(position, out var row))
            {
                row.Update(matchIds[position]);
                kept.Add(row);
            }
            else
            {
                var created = ScheduleMatchRow.Create(workspaceId, tournamentId, position,
                    matchIds[position]);
                db.Set<ScheduleMatchRow>().Add(created);
                kept.Add(created);
            }
        }
        foreach (var row in existing.Where(row => row.Position >= matchIds.Length))
        {
            db.Set<ScheduleMatchRow>().Remove(row);
        }
        existing.Clear();
        existing.AddRange(kept.OrderBy(row => row.Position));
    }

    private void SyncOccupancySlots(List<OccupancySlotRow> existing, Guid workspaceId,
        string tournamentId, long[] slotIndices)
    {
        var byPosition = existing.ToDictionary(row => row.Position);
        var kept = new List<OccupancySlotRow>(slotIndices.Length);
        for (var position = 0; position < slotIndices.Length; position++)
        {
            if (byPosition.TryGetValue(position, out var row))
            {
                row.Update(slotIndices[position]);
                kept.Add(row);
            }
            else
            {
                var created = OccupancySlotRow.Create(workspaceId, tournamentId, position,
                    slotIndices[position]);
                db.Set<OccupancySlotRow>().Add(created);
                kept.Add(created);
            }
        }
        foreach (var row in existing.Where(row => row.Position >= slotIndices.Length))
        {
            db.Set<OccupancySlotRow>().Remove(row);
        }
        existing.Clear();
        existing.AddRange(kept.OrderBy(row => row.Position));
    }

    private async Task<Dictionary<string, GameBundle>> LoadGameBundlesAsync(Guid workspaceId,
        IReadOnlyCollection<string> gameIds, bool tracking, CancellationToken cancellationToken)
    {
        var ids = gameIds.ToArray();
        var gamesQuery = db.Set<GameRow>().Where(row => row.WorkspaceId == workspaceId &&
            ids.Contains(row.GameId));
        var teamsQuery = db.Set<GameTeamRow>().Where(row => row.WorkspaceId == workspaceId &&
            ids.Contains(row.GameId));
        var matchesQuery = db.Set<GameMatchRow>().Where(row => row.WorkspaceId == workspaceId &&
            ids.Contains(row.GameId));
        var choicesQuery = db.Set<GameCourtChoiceRow>().Where(row => row.WorkspaceId == workspaceId &&
            ids.Contains(row.GameId));
        if (!tracking)
        {
            gamesQuery = gamesQuery.AsNoTracking();
            teamsQuery = teamsQuery.AsNoTracking();
            matchesQuery = matchesQuery.AsNoTracking();
            choicesQuery = choicesQuery.AsNoTracking();
        }
        var games = await gamesQuery.ToListAsync(cancellationToken);
        if (games.Count == 0)
        {
            return new Dictionary<string, GameBundle>(StringComparer.Ordinal);
        }
        var teams = await teamsQuery.ToListAsync(cancellationToken);
        var matches = await matchesQuery.ToListAsync(cancellationToken);
        var choices = await choicesQuery.ToListAsync(cancellationToken);
        var result = new Dictionary<string, GameBundle>(StringComparer.Ordinal);
        foreach (var game in games)
        {
            result.Add(game.GameId, new GameBundle(game,
                teams.Where(row => row.GameId == game.GameId).OrderBy(row => row.Position).ToList(),
                matches.Where(row => row.GameId == game.GameId).OrderBy(row => row.Position)
                    .ToList(),
                choices.Where(row => row.GameId == game.GameId).OrderBy(row => row.Position)
                    .ToList()));
        }
        return result;
    }

    private async Task<Dictionary<Target, object?>> LoadTournamentValuesAsync(Guid workspaceId,
        IReadOnlySet<Target> targets, CancellationToken cancellationToken)
    {
        var result = new Dictionary<Target, object?>();
        if (targets.Count == 0)
        {
            return result;
        }
        var playTargets = targets.Where(target => target.Kind == "play").ToList();
        var scheduleTargets = targets.Where(target => target.Kind == "schedule").ToList();
        var occupancyTargets = targets.Where(target => target.Kind == "occupancy").ToList();
        var scoreTargets = targets.Where(target => target.Kind == "score").ToList();
        var playIds = playTargets.Select(target => target.Id).Distinct(StringComparer.Ordinal)
            .ToArray();
        if (playIds.Length > 0)
        {
            var rows = await db.Set<PlayRow>().AsNoTracking()
                .Where(row => row.WorkspaceId == workspaceId && playIds.Contains(row.TournamentId))
                .ToListAsync(cancellationToken);
            var byId = rows.ToDictionary(row => row.TournamentId, StringComparer.Ordinal);
            foreach (var target in playTargets)
            {
                if (byId.TryGetValue(target.Id, out var row))
                {
                    result.Add(target, new TournamentWire.Play { State = row.State });
                }
            }
        }
        var scheduleIds = scheduleTargets.Select(target => target.Id)
            .Distinct(StringComparer.Ordinal).ToArray();
        if (scheduleIds.Length > 0)
        {
            var rows = await db.Set<ScheduleRow>().AsNoTracking()
                .Where(row => row.WorkspaceId == workspaceId &&
                    scheduleIds.Contains(row.TournamentId))
                .ToListAsync(cancellationToken);
            var byId = rows.ToDictionary(row => row.TournamentId, StringComparer.Ordinal);
            var children = (await db.Set<ScheduleMatchRow>().AsNoTracking()
                .Where(row => row.WorkspaceId == workspaceId &&
                    scheduleIds.Contains(row.TournamentId))
                .ToListAsync(cancellationToken))
                .GroupBy(row => row.TournamentId, StringComparer.Ordinal)
                .ToDictionary(group => group.Key, group => group.ToList(), StringComparer.Ordinal);
            foreach (var target in scheduleTargets)
            {
                if (!byId.ContainsKey(target.Id))
                {
                    continue;
                }
                var matchIds = children.TryGetValue(target.Id, out var matches) ?
                    matches.OrderBy(row => row.Position).Select(row => row.MatchId).ToArray() : [];
                result.Add(target, new TournamentWire.Schedule { MatchIds = matchIds });
            }
        }
        var occupancyIds = occupancyTargets.Select(target => target.Id)
            .Distinct(StringComparer.Ordinal).ToArray();
        if (occupancyIds.Length > 0)
        {
            var rows = await db.Set<OccupancyRow>().AsNoTracking()
                .Where(row => row.WorkspaceId == workspaceId &&
                    occupancyIds.Contains(row.TournamentId))
                .ToListAsync(cancellationToken);
            var byId = rows.ToDictionary(row => row.TournamentId, StringComparer.Ordinal);
            var children = (await db.Set<OccupancySlotRow>().AsNoTracking()
                .Where(row => row.WorkspaceId == workspaceId &&
                    occupancyIds.Contains(row.TournamentId))
                .ToListAsync(cancellationToken))
                .GroupBy(row => row.TournamentId, StringComparer.Ordinal)
                .ToDictionary(group => group.Key, group => group.ToList(), StringComparer.Ordinal);
            foreach (var target in occupancyTargets)
            {
                if (!byId.ContainsKey(target.Id))
                {
                    continue;
                }
                var slots = children.TryGetValue(target.Id, out var items) ?
                    items.OrderBy(row => row.Position).Select(row => row.SlotIndex).ToArray() : [];
                result.Add(target, new TournamentWire.Occupancy { SlotIndices = slots });
            }
        }
        if (scoreTargets.Count > 0)
        {
            var scoreIds = scoreTargets.Select(target => target.Id)
                .Distinct(StringComparer.Ordinal).ToArray();
            var rows = await db.Set<ScoreRow>().AsNoTracking()
                .Where(row => row.WorkspaceId == workspaceId &&
                    scoreIds.Contains(row.TournamentId))
                .ToListAsync(cancellationToken);
            var byKey = rows.ToDictionary(row => (row.TournamentId, row.MatchId));
            foreach (var target in scoreTargets)
            {
                if (byKey.TryGetValue((target.Id, target.Child), out var row))
                {
                    result.Add(target, new TournamentWire.Score
                    {
                        Home = row.Home,
                        Away = row.Away,
                    });
                }
            }
        }
        return result;
    }

    private static object ParseValue(Target target, JsonElement value) => target.Kind switch
    {
        "game" => GameWireParser.Parse(value, target.Id, "game"),
        "play" => TournamentWireParser.ParsePlay(value, "play"),
        "schedule" => TournamentWireParser.ParseSchedule(value, "schedule"),
        "occupancy" => TournamentWireParser.ParseOccupancy(value, "occupancy"),
        "score" => TournamentWireParser.ParseScore(value, "score"),
        _ => throw new InvalidOperationException(),
    };

    private static void ValidateTarget(Target target)
    {
        switch (target.Kind)
        {
            case "game":
                if (!string.IsNullOrEmpty(target.Child))
                {
                    WireParser.Invalid("game target must not have a child ID.");
                }
                if (string.IsNullOrEmpty(target.Id) || target.Id.Length > 128)
                {
                    WireParser.Invalid(
                        "gameId must be a non-empty string of at most 128 characters.");
                }
                break;
            case "play":
            case "schedule":
            case "occupancy":
                if (!string.IsNullOrEmpty(target.Child))
                {
                    WireParser.Invalid($"{target.Kind} target must not have a child ID.");
                }
                if (string.IsNullOrEmpty(target.Id))
                {
                    WireParser.Invalid($"{target.Kind}.tournamentId must be a canonical lowercase UUID.");
                }
                WireParser.Uuid(target.Id, $"{target.Kind}.tournamentId");
                break;
            case "score":
                if (string.IsNullOrEmpty(target.Id) || string.IsNullOrEmpty(target.Child))
                {
                    WireParser.Invalid("score target requires tournamentId and matchId.");
                }
                WireParser.Uuid(target.Id, "score.tournamentId");
                WireParser.Uuid(target.Child, "score.matchId");
                break;
        }
    }
}
