using System.Diagnostics.CodeAnalysis;

namespace Klasownia.Api.Classroom;

internal static class GroupReplacement
{
    [DoesNotReturn]
    private static void Invalid() => throw new InvalidEditException();

    internal static void Validate(IReadOnlyList<ParsedMutation> changes)
    {
        var records = new Dictionary<Target, ParsedMutation>();
        foreach (var change in changes)
        {
            if (!change.IsRemove && !records.TryAdd(change.Target, change))
            {
                Invalid();
            }
        }
        var consumed = new HashSet<Target>();
        var slots = new Dictionary<string, Guid>(StringComparer.Ordinal);
        var groupIds = records.Keys.Where(target => target.Kind == GroupTargets.Scope)
            .Select(GroupTargets.GroupId).Distinct().ToArray();

        T Take<T>(Target target) where T : class
        {
            if (!records.TryGetValue(target, out var change) || change.Value is not T value)
            {
                throw new InvalidEditException();
            }
            consumed.Add(target);
            return value;
        }

        foreach (var groupId in groupIds)
        {
            var scope = Take<ScopeValue>(GroupTargets.Group(GroupTargets.Scope, groupId));
            var lifecycle = Take<LifecycleValue>(GroupTargets.Group(GroupTargets.Lifecycle, groupId));
            var name = Take<NameValue>(GroupTargets.Group(GroupTargets.Name, groupId));
            var membership = Take<MembershipValue>(GroupTargets.Group(GroupTargets.Membership, groupId));
            var order = Take<OrderValue>(GroupTargets.Group(GroupTargets.Order, groupId));
            var session = Take<SessionValue>(GroupTargets.Group(GroupTargets.Session, groupId));
            var draw = Take<DrawValue>(GroupTargets.Group(GroupTargets.Draw, groupId));
            var division = Take<DivisionValue>(GroupTargets.Group(GroupTargets.Division, groupId));

            if ((scope.Scope == "class") != (scope.Tool is null))
            {
                Invalid();
            }
            if ((scope.Scope == "quick") != (name.Name is null))
            {
                Invalid();
            }
            if (scope.Scope == "quick")
            {
                if (scope.Tool is null || lifecycle.State != "active" || !slots.TryAdd(scope.Tool, groupId))
                {
                    Invalid();
                }
            }
            var members = membership.ParticipantIds.ToHashSet();
            if (order.ParticipantIds.Length != members.Count ||
                !order.ParticipantIds.All(members.Contains))
            {
                Invalid();
            }
            if (!session.AbsentIds.All(members.Contains) ||
                !session.GuestIds.All(id => !members.Contains(id)))
            {
                Invalid();
            }
            var live = new HashSet<Guid>(order.ParticipantIds);
            live.UnionWith(session.GuestIds);
            var labels = new HashSet<long>();
            foreach (var participantId in live)
            {
                var profile = Take<ProfileValue>(GroupTargets.ProfileOf(groupId, participantId));
                if (profile.Guest != !members.Contains(participantId) || !labels.Add(profile.Label))
                {
                    Invalid();
                }
            }

            if (draw.Realized)
            {
                if (scope.Scope != "class" && scope.Tool != "losik")
                {
                    Invalid();
                }
                var references = new HashSet<Guid>(draw.Queue);
                if (draw.WinnerId is { } winner)
                {
                    references.Add(winner);
                }
                foreach (var capture in draw.Captured ?? [])
                {
                    if (live.Contains(capture.ParticipantId) || !references.Remove(capture.ParticipantId))
                    {
                        Invalid();
                    }
                }
                if (references.Any(reference => !live.Contains(reference)))
                {
                    Invalid();
                }
            }
            if (division.Realized)
            {
                if (scope.Scope != "class" && scope.Tool != "sklady")
                {
                    Invalid();
                }
                var assigned = division.Teams.SelectMany(team => team.ParticipantIds).ToHashSet();
                var captured = (division.Captured ?? []).Select(capture => capture.ParticipantId).ToHashSet();
                if (assigned.Any(id => !live.Contains(id) && !captured.Contains(id)))
                {
                    Invalid();
                }
                if ((division.Captured ?? []).Any(capture =>
                    !assigned.Contains(capture.ParticipantId) || live.Contains(capture.ParticipantId)))
                {
                    Invalid();
                }
            }
        }

        foreach (var tool in GroupTargets.Tools)
        {
            var target = GroupTargets.QuickOf(tool);
            var quick = Take<QuickValue>(target);
            Guid? expected = slots.TryGetValue(tool, out var groupId) ? groupId : null;
            if (quick.GroupId != expected)
            {
                Invalid();
            }
        }

        foreach (var target in records.Keys.Where(target => target.Kind == GroupTargets.Arrangement).ToArray())
        {
            _ = Take<ArrangementValue>(target);
        }

        if (records.Keys.Any(target => !consumed.Contains(target)))
        {
            Invalid();
        }
    }
}
