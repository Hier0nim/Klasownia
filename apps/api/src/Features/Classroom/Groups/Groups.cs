using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

internal sealed class Groups(KlasowniaDbContext db, RowProtector protector)
{
    internal static void Configure(ModelBuilder modelBuilder) => GroupModel.Configure(modelBuilder);

    internal async Task ApplyAsync(Edit edit, CancellationToken cancellationToken)
    {
        var changes = new Dictionary<Target, ParsedMutation>();
        var ordered = new List<ParsedMutation>();
        foreach (var (target, mutation) in edit.Changes)
        {
            if (!GroupTargets.IsOwn(target.Kind))
            {
                continue;
            }
            GroupTargets.ValidateOwn(target);
            var isRemove = mutation.Value is null || mutation.Value.Value.ValueKind == JsonValueKind.Null;
            ParsedMutation parsed;
            if (isRemove)
            {
                if (target.Kind == GroupTargets.Quick || mutation.Expected == "absent")
                {
                    throw new InvalidEditException();
                }
                parsed = new ParsedMutation(target, mutation, true, null);
            }
            else
            {
                var value = ValueParser.ParseValue(target.Kind, mutation.Value!.Value);
                parsed = new ParsedMutation(target, mutation, false, value);
            }
            if (!changes.TryAdd(target, parsed))
            {
                throw new InvalidEditException();
            }
            ordered.Add(parsed);
        }
        if (ordered.Count == 0)
        {
            return;
        }
        if (edit.Replacing)
        {
            GroupReplacement.Validate(ordered);
        }
        else
        {
            var guarded = new HashSet<Target>();
            foreach (var target in edit.Guarded)
            {
                if (!GroupTargets.IsOwn(target.Kind))
                {
                    continue;
                }
                GroupTargets.ValidateOwn(target);
                guarded.Add(target);
            }
            foreach (var change in ordered)
            {
                guarded.Add(change.Target);
            }
            var snapshots = new Dictionary<Target, RawSnapshot?>();
            foreach (var target in guarded)
            {
                snapshots[target] = await GroupSnapshots.LoadAsync(db, edit.WorkspaceId, target, cancellationToken);
            }
            var groupsNeedingLabels = new HashSet<Guid>();
            foreach (var change in ordered)
            {
                if (change.Target.Kind == GroupTargets.Profile && !change.IsRemove &&
                    change.Expected == "absent")
                {
                    groupsNeedingLabels.Add(GroupTargets.GroupId(change.Target));
                }
            }
            var labels = new Dictionary<Guid, List<long>>();
            foreach (var groupId in groupsNeedingLabels)
            {
                labels[groupId] = await db.Set<GroupProfileRow>().AsNoTracking()
                    .Where(r => r.WorkspaceId == edit.WorkspaceId && r.GroupId == groupId)
                    .Select(r => r.Label).ToListAsync(cancellationToken);
            }
            new GroupDomain(edit, changes, snapshots, guarded, protector, labels).Run();
        }
        var writer = new GroupWriter(db, protector, edit.WorkspaceId, cancellationToken);
        foreach (var change in ordered)
        {
            await writer.ApplyAsync(change);
        }
    }

    internal async Task<Dictionary<Target, object>> ReadAsync(Guid workspaceId,
        IReadOnlySet<Target> targets, CancellationToken cancellationToken)
    {
        var result = new Dictionary<Target, object>();
        var profiles = targets.Where(t => t.Kind == GroupTargets.Profile).ToArray();
        if (profiles.Length > 0)
        {
            var groups = profiles.Select(GroupTargets.GroupId).Distinct().ToArray();
            var ids = profiles.Select(GroupTargets.ParticipantId).Distinct().ToArray();
            var requested = db.Set<GroupProfileRow>().AsNoTracking()
                .Where(r => r.WorkspaceId == workspaceId && groups.Contains(r.GroupId) && ids.Contains(r.ParticipantId));
            await foreach (var row in requested.AsAsyncEnumerable().WithCancellation(cancellationToken))
            {
                var target = GroupTargets.ProfileOf(row.GroupId, row.ParticipantId);
                if (targets.Contains(target))
                {
                    var value = GroupSnapshots.Build(target, new RawSnapshot { Profile = row }, protector);
                    result[target] = GroupWire.Serialize(target.Kind, value);
                }
            }
        }
        foreach (var target in targets)
        {
            if (target.Kind == GroupTargets.Profile || !GroupTargets.IsOwn(target.Kind))
            {
                continue;
            }
            GroupTargets.ValidateOwn(target);
            var snapshot = await GroupSnapshots.LoadAsync(db, workspaceId, target, cancellationToken);
            if (snapshot is null)
            {
                continue;
            }
            var value = GroupSnapshots.Build(target, snapshot, protector);
            result[target] = GroupWire.Serialize(target.Kind, value);
        }
        return result;
    }

    internal async Task ClearAsync(Guid workspaceId, CancellationToken cancellationToken)
    {
        await db.Set<GroupArrangementRow>().Where(r => r.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<GroupQuickRow>().Where(r => r.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Set<GroupScopeRow>().Where(r => r.WorkspaceId == workspaceId)
            .ExecuteDeleteAsync(cancellationToken);
    }
}
