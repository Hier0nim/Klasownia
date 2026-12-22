using System.Diagnostics.CodeAnalysis;
using System.Text.Json;

namespace Klasownia.Api.Classroom;

internal sealed class GroupDomain
{
    private readonly Edit _edit;
    private readonly IReadOnlyDictionary<Target, ParsedMutation> _changes;
    private readonly IReadOnlyDictionary<Target, RawSnapshot?> _snapshots;
    private readonly HashSet<Target> _guarded;
    private readonly RowProtector _protector;
    private readonly IReadOnlyDictionary<Guid, List<long>> _existingProfileLabels;
    private readonly Dictionary<Target, object?> _parsedCurrent = [];
    private readonly Dictionary<Guid, (Guid[] Ids, HashSet<Guid> Set)> _memberships = [];
    private readonly Dictionary<Guid, (Guid[] Ids, HashSet<Guid> Set)> _orders = [];
    private readonly Dictionary<Guid, (Guid[] GuestIds, HashSet<Guid> Absent, HashSet<Guid> Guests)> _sessions = [];
    private readonly Dictionary<Guid, Dictionary<long, Guid>> _addedProfileLabels = [];

    internal GroupDomain(Edit edit, IReadOnlyDictionary<Target, ParsedMutation> changes,
        IReadOnlyDictionary<Target, RawSnapshot?> snapshots, HashSet<Target> guarded,
        RowProtector protector, IReadOnlyDictionary<Guid, List<long>> existingProfileLabels)
    {
        _edit = edit;
        _changes = changes;
        _snapshots = snapshots;
        _guarded = guarded;
        _protector = protector;
        _existingProfileLabels = existingProfileLabels;
    }

    [DoesNotReturn]
    private static void Invalid() => throw new InvalidEditException();

    internal void Run()
    {
        ValidateGroupDeletion();
        var groupLifecycle = new Dictionary<Guid, bool>();
        foreach (var change in _changes.Values)
        {
            if (GroupTargets.HasGroupOwner(change.Target))
            {
                var groupId = GroupTargets.GroupId(change.Target);
                groupLifecycle[groupId] = (groupLifecycle.TryGetValue(groupId, out var current) && current) ||
                    change.Target.Kind != GroupTargets.Lifecycle;
            }
            ValidateChange(change);
        }
        ValidateAddedProfileLabels();
        foreach (var (groupId, needsActive) in groupLifecycle)
        {
            ValidateGroup(groupId, needsActive);
        }
        ValidateQuickLinks();
        ValidateFinalGraph();
    }

    private bool Guarded(Target target) => _guarded.Contains(target);

    private void RequireGuarded(Target target, string description)
    {
        if (!Guarded(target))
        {
            Invalid();
        }
    }

    private object? Current(Target target, string description)
    {
        RequireGuarded(target, description);
        if (_parsedCurrent.TryGetValue(target, out var cached))
        {
            return cached;
        }
        object? value = null;
        if (_snapshots.TryGetValue(target, out var snapshot) && snapshot is not null)
        {
            value = GroupSnapshots.Build(target, snapshot, _protector);
        }
        _parsedCurrent[target] = value;
        return value;
    }

    private object? Final(Target target, string description)
    {
        RequireGuarded(target, description);
        if (_changes.TryGetValue(target, out var change))
        {
            return change.IsRemove ? null : change.Value;
        }
        return Current(target, description);
    }

    private T RequireFinal<T>(Target target, string description) where T : class
    {
        return Final(target, description) as T ?? throw new InvalidEditException();
    }

    private (Guid[] Ids, HashSet<Guid> Set) FinalMembership(Guid groupId, string description)
    {
        if (_memberships.TryGetValue(groupId, out var cached))
        {
            return cached;
        }
        var ids = (Final(GroupTargets.Group(GroupTargets.Membership, groupId), description)
            as MembershipValue)?.ParticipantIds ?? [];
        var result = (ids, ids.ToHashSet());
        _memberships[groupId] = result;
        return result;
    }

    private (Guid[] Ids, HashSet<Guid> Set) FinalOrder(Guid groupId, string description)
    {
        if (_orders.TryGetValue(groupId, out var cached))
        {
            return cached;
        }
        var value = Final(GroupTargets.Group(GroupTargets.Order, groupId), description) as OrderValue;
        if (value is null)
        {
            Invalid();
        }
        var result = (value.ParticipantIds, value.ParticipantIds.ToHashSet());
        _orders[groupId] = result;
        return result;
    }

    private (Guid[] GuestIds, HashSet<Guid> Absent, HashSet<Guid> Guests) FinalSession(
        Guid groupId, string description)
    {
        if (_sessions.TryGetValue(groupId, out var cached))
        {
            return cached;
        }
        var value = Final(GroupTargets.Group(GroupTargets.Session, groupId), description) as SessionValue ??
            new SessionValue([], []);
        var result = (value.GuestIds, value.AbsentIds.ToHashSet(), value.GuestIds.ToHashSet());
        _sessions[groupId] = result;
        return result;
    }

    private static bool SameIds((Guid[] Ids, HashSet<Guid> Set) left, (Guid[] Ids, HashSet<Guid> Set) right) =>
        left.Ids.Length == right.Ids.Length && left.Ids.All(right.Set.Contains);

    private (Guid[] Ids, HashSet<Guid> Set) RequireMatchingRosterOrder(Guid groupId, string description)
    {
        var membership = FinalMembership(groupId, description);
        var order = FinalOrder(groupId, description);
        if (!SameIds(membership, order))
        {
            Invalid();
        }
        return membership;
    }

    private static (string Scope, string? Tool) ScopeOwner(ScopeValue record)
    {
        if (record.Scope == "class")
        {
            if (record.Tool is not null)
            {
                Invalid();
            }
            return ("class", null);
        }
        if (record.Scope is not ("quick" or "named") || record.Tool is null ||
            !GroupTargets.Tools.Contains(record.Tool, StringComparer.Ordinal))
        {
            Invalid();
        }
        return (record.Scope, record.Tool);
    }

    private void ValidateChange(ParsedMutation change)
    {
        if (change.Target.Kind == GroupTargets.Profile)
        {
            ValidateProfile(change);
            return;
        }
        if (change.IsRemove)
        {
            return;
        }
        switch (change.Target.Kind)
        {
            case GroupTargets.Scope:
                ValidateScope(change);
                return;
            case GroupTargets.Lifecycle:
                ValidateLifecycle(change);
                return;
            case GroupTargets.Name:
                ValidateName(change);
                return;
            case GroupTargets.Membership:
                ValidateMembership(change);
                return;
            case GroupTargets.Order:
                RequireMatchingRosterOrder(GroupTargets.GroupId(change.Target), "exact roster order");
                return;
            case GroupTargets.Session:
                ValidateSession(change);
                return;
            case GroupTargets.Quick:
                return;
            case GroupTargets.Draw:
                ValidateDraw(change);
                return;
            case GroupTargets.Division:
                ValidateDivision(change);
                return;
            case GroupTargets.Arrangement:
                ValidateArrangement(change);
                return;
        }
    }

    private void ValidateGroup(Guid groupId, bool requiresActiveLifecycle)
    {
        var coreRefs = GroupTargets.CoreKinds.Select(kind => GroupTargets.Group(kind, groupId)).ToArray();
        var refs = new[] { GroupTargets.Group(GroupTargets.Scope, groupId) }.Concat(coreRefs).ToArray();
        ParsedMutation? ChangeOf(Target target) => _changes.GetValueOrDefault(target);
        static bool AbsentPut(ParsedMutation? change) =>
            change is not null && !change.IsRemove && change.Expected == "absent";

        if (AbsentPut(ChangeOf(refs[0])))
        {
            foreach (var reference in coreRefs)
            {
                var change = ChangeOf(reference);
                if (!AbsentPut(change))
                {
                    Invalid();
                }
                if (reference.Kind == GroupTargets.Draw &&
                    ((DrawValue)change!.Value!).Status != "empty")
                {
                    Invalid();
                }
                if (reference.Kind == GroupTargets.Division &&
                    ((DivisionValue)change!.Value!).Realized)
                {
                    Invalid();
                }
            }
        }
        else
        {
            foreach (var reference in coreRefs)
            {
                if (AbsentPut(ChangeOf(reference)))
                {
                    Invalid();
                }
            }
        }
        if (refs.Any(reference => ChangeOf(reference)?.IsRemove == true))
        {
            foreach (var reference in refs)
            {
                if (ChangeOf(reference)?.IsRemove != true)
                {
                    Invalid();
                }
            }
            return;
        }
        var membershipRef = GroupTargets.Group(GroupTargets.Membership, groupId);
        var sessionRef = GroupTargets.Group(GroupTargets.Session, groupId);
        if (Guarded(membershipRef) && Guarded(sessionRef))
        {
            var membership = FinalMembership(groupId, "group validation");
            var session = FinalSession(groupId, "group validation");
            foreach (var absent in session.Absent)
            {
                if (!membership.Set.Contains(absent))
                {
                    Invalid();
                }
            }
            foreach (var guest in session.GuestIds)
            {
                if (membership.Set.Contains(guest))
                {
                    Invalid();
                }
            }
        }
        var orderRef = GroupTargets.Group(GroupTargets.Order, groupId);
        if (Guarded(orderRef) && Guarded(membershipRef))
        {
            RequireMatchingRosterOrder(groupId, $"order consistency for {groupId}");
        }
        var scopeRef = GroupTargets.Group(GroupTargets.Scope, groupId);
        var nameRef = GroupTargets.Group(GroupTargets.Name, groupId);
        if (Guarded(scopeRef) && Guarded(nameRef))
        {
            var scope = ScopeOwner(RequireFinal<ScopeValue>(scopeRef, $"scope for {groupId}"));
            var name = RequireFinal<NameValue>(nameRef, $"name for {groupId}").Name;
            if ((scope.Scope == "quick" && name is not null) ||
                (scope.Scope != "quick" && name is null))
            {
                Invalid();
            }
        }
        if (requiresActiveLifecycle)
        {
            var lifecycle = Final(GroupTargets.Group(GroupTargets.Lifecycle, groupId), "group work") as LifecycleValue;
            if (lifecycle is null || lifecycle.State != "active")
            {
                Invalid();
            }
        }
    }

    private void ValidateScope(ParsedMutation change)
    {
        var groupId = GroupTargets.GroupId(change.Target);
        var newScope = ScopeOwner((ScopeValue)change.Value!);
        if (change.Expected == "absent")
        {
            return;
        }
        var oldRecord = Current(GroupTargets.Group(GroupTargets.Scope, groupId), "scope change") as ScopeValue;
        if (oldRecord is null)
        {
            Invalid();
        }
        var oldScope = ScopeOwner(oldRecord);
        if (oldScope.Scope == "quick")
        {
            if (newScope.Scope == "quick")
            {
                Invalid();
            }
            if (newScope.Scope == "named" && newScope.Tool != oldScope.Tool)
            {
                Invalid();
            }
            var nameChange = _changes.GetValueOrDefault(GroupTargets.Group(GroupTargets.Name, groupId));
            if (nameChange is null || nameChange.IsRemove ||
                ((NameValue)nameChange.Value!).Name is null)
            {
                Invalid();
            }
        }
        else if (oldScope.Scope == "class")
        {
            if (newScope.Scope != "class")
            {
                Invalid();
            }
        }
        else if (newScope.Scope == "quick")
        {
            Invalid();
        }
        else if (newScope.Scope == "named" && newScope.Tool != oldScope.Tool)
        {
            Invalid();
        }
        foreach (var candidate in _changes.Values)
        {
            if (GroupTargets.HasGroupOwner(candidate.Target) &&
                GroupTargets.GroupId(candidate.Target) == groupId)
            {
                if (newScope.Scope == "class" && oldScope.Scope != "class" &&
                    PromotionEdit(groupId, candidate))
                {
                    continue;
                }
                if (candidate.Target.Kind != GroupTargets.Scope &&
                    candidate.Target.Kind != GroupTargets.Name)
                {
                    Invalid();
                }
            }
        }
    }

    private bool PromotionEdit(Guid groupId, ParsedMutation change)
    {
        bool Removed(Guid participantId)
        {
            var profile = _changes.GetValueOrDefault(GroupTargets.ProfileOf(groupId, participantId));
            return profile?.IsRemove == true;
        }
        switch (change.Target.Kind)
        {
            case GroupTargets.Membership:
            case GroupTargets.Order:
                return true;
            case GroupTargets.Profile:
                {
                    var profile = change.IsRemove
                        ? Current(change.Target, "removed member") as ProfileValue
                        : change.Value as ProfileValue;
                    return profile is not null && !profile.Guest;
                }
            case GroupTargets.Session:
                {
                    var before = Current(change.Target, "promotion") as SessionValue;
                    var after = Final(change.Target, "promotion") as SessionValue;
                    if (before is null || after is null || !before.AbsentIds.Any(Removed))
                    {
                        return false;
                    }
                    var remaining = before.AbsentIds.Where(id => !Removed(id)).ToArray();
                    return remaining.SequenceEqual(after.AbsentIds) &&
                        before.GuestIds.SequenceEqual(after.GuestIds);
                }
            case GroupTargets.Draw:
                {
                    var draw = Current(change.Target, "promotion") as DrawValue;
                    return draw?.Realized == true && DrawReferences(draw).Any(Removed);
                }
            case GroupTargets.Division:
                {
                    var division = Current(change.Target, "promotion") as DivisionValue;
                    return division?.Realized == true &&
                        division.Teams.Any(team => team.ParticipantIds.Any(Removed));
                }
            default:
                return false;
        }
    }

    private void ValidateLifecycle(ParsedMutation change)
    {
        var groupId = GroupTargets.GroupId(change.Target);
        var next = ((LifecycleValue)change.Value!).State;
        if (next != "archived")
        {
            return;
        }
        var scope = ScopeOwner(RequireFinal<ScopeValue>(
            GroupTargets.Group(GroupTargets.Scope, groupId), $"lifecycle archive for {groupId}"));
        if (scope.Scope == "quick")
        {
            Invalid();
        }
    }

    private void ValidateName(ParsedMutation change)
    {
        var groupId = GroupTargets.GroupId(change.Target);
        var name = ((NameValue)change.Value!).Name;
        var scope = ScopeOwner(RequireFinal<ScopeValue>(
            GroupTargets.Group(GroupTargets.Scope, groupId), $"name for {groupId}"));
        if (scope.Scope == "quick")
        {
            if (name is not null)
            {
                Invalid();
            }
        }
        else if (name is null)
        {
            Invalid();
        }
    }

    private void RequireAddedProfile(Guid groupId, Guid participantId, bool guest)
    {
        var change = _changes.GetValueOrDefault(GroupTargets.ProfileOf(groupId, participantId));
        if (change is null || change.IsRemove || ((ProfileValue)change.Value!).Guest != guest)
        {
            Invalid();
        }
    }

    private void RequireRemovedProfileChange(Guid groupId, Guid participantId)
    {
        if (!_changes.ContainsKey(GroupTargets.ProfileOf(groupId, participantId)))
        {
            Invalid();
        }
    }

    private void ValidateMembership(ParsedMutation change)
    {
        var groupId = GroupTargets.GroupId(change.Target);
        var oldIds = (Current(change.Target, "membership change") as MembershipValue)?.ParticipantIds ?? [];
        var membership = RequireMatchingRosterOrder(groupId, "membership change");
        RequireGuarded(GroupTargets.Group(GroupTargets.Session, groupId), "membership change");
        var oldSet = oldIds.ToHashSet();
        foreach (var added in membership.Ids)
        {
            if (!oldSet.Contains(added))
            {
                RequireAddedProfile(groupId, added, guest: false);
            }
        }
        var removedIds = oldIds.Where(id => !membership.Set.Contains(id)).ToArray();
        if (removedIds.Length == 0)
        {
            return;
        }
        var session = FinalSession(groupId, "membership change");
        foreach (var removed in removedIds)
        {
            RequireRemovedProfileChange(groupId, removed);
            var profile = Final(GroupTargets.ProfileOf(groupId, removed), "membership change") as ProfileValue;
            if (profile is not null && profile.Guest != true)
            {
                Invalid();
            }
            if (profile is not null && !session.Guests.Contains(removed))
            {
                Invalid();
            }
        }
    }

    private void ValidateSession(ParsedMutation change)
    {
        var groupId = GroupTargets.GroupId(change.Target);
        var oldValue = Current(change.Target, "session change") as SessionValue ?? new SessionValue([], []);
        var session = FinalSession(groupId, "session change");
        var oldGuests = oldValue.GuestIds.ToHashSet();
        foreach (var added in session.GuestIds)
        {
            if (!oldGuests.Contains(added))
            {
                RequireAddedProfile(groupId, added, guest: true);
            }
        }
        var removedGuests = oldValue.GuestIds.Where(id => !session.Guests.Contains(id)).ToArray();
        if (removedGuests.Length == 0)
        {
            return;
        }
        var membership = FinalMembership(groupId, "session change");
        foreach (var removed in removedGuests)
        {
            RequireRemovedProfileChange(groupId, removed);
            var profile = Final(GroupTargets.ProfileOf(groupId, removed), "session change") as ProfileValue;
            if (profile is not null && (profile.Guest != false || !membership.Set.Contains(removed)))
            {
                Invalid();
            }
        }
    }

    private void ValidateAddedProfileLabels()
    {
        foreach (var (groupId, additions) in _addedProfileLabels)
        {
            var used = new HashSet<long>(
                _existingProfileLabels.TryGetValue(groupId, out var labels) ? labels : []);
            foreach (var (label, _) in additions)
            {
                if (!used.Add(label))
                {
                    Invalid();
                }
            }
        }
    }

    private void ValidateProfileRemoval(Guid groupId, Guid participantId, ProfileValue before)
    {
        var target = GroupTargets.Group(GroupTargets.Draw, groupId);
        RequireGuarded(target, "profile removal");
        var oldDraw = Current(target, "profile removal") as DrawValue;
        if (oldDraw is null)
        {
            Invalid();
        }
        var finalDraw = Final(target, "profile removal") as DrawValue;
        if (finalDraw is null)
        {
            if (_changes.TryGetValue(target, out var drawChange) && drawChange.IsRemove)
            {
                return;
            }
            Invalid();
        }
        if (!oldDraw.Realized || !DrawReferences(oldDraw).Contains(participantId))
        {
            return;
        }
        // A guest can leave while other pupils leave or rejoin the queue.
        var absent = before.Guest ? FinalSession(groupId, "profile removal").Absent : null;
        var waiting = oldDraw.Queue.Where(id => absent?.Contains(id) != true).ToArray();
        var winner = oldDraw.WinnerId is { } winnerId && absent?.Contains(winnerId) == true ? null : oldDraw.WinnerId;
        if (!finalDraw.Realized || finalDraw.WinnerId != winner ||
            (!before.Guest && finalDraw.Queue.Length != waiting.Length) ||
            !finalDraw.Queue.Take(waiting.Length).SequenceEqual(waiting) || finalDraw.NoRepeat != oldDraw.NoRepeat ||
            finalDraw.DrawnIds?.Length != oldDraw.DrawnIds?.Length ||
            (finalDraw.DrawnIds is not null && oldDraw.DrawnIds is not null &&
                !finalDraw.DrawnIds.SequenceEqual(oldDraw.DrawnIds)))
        {
            Invalid();
        }
        var captured = finalDraw.Captured?.FirstOrDefault(entry => entry.ParticipantId == participantId);
        if (captured is null ||
            captured.DisplayName != before.DisplayName || captured.Label != before.Label)
        {
            Invalid();
        }
    }

    private void ValidateDivisionProfileRemoval(Guid groupId, Guid participantId, ProfileValue before)
    {
        var target = GroupTargets.Group(GroupTargets.Division, groupId);
        RequireGuarded(target, "division profile removal");
        var oldDivision = Current(target, "division profile removal") as DivisionValue;
        if (oldDivision is null)
        {
            Invalid();
        }
        var finalDivision = Final(target, "division profile removal") as DivisionValue;
        if (finalDivision is null)
        {
            if (_changes.TryGetValue(target, out var divisionChange) && divisionChange.IsRemove)
            {
                return;
            }
            Invalid();
        }
        if (!oldDivision.Realized)
        {
            return;
        }
        var referenced = oldDivision.Teams.Any(team => team.ParticipantIds.Contains(participantId));
        if (!referenced)
        {
            return;
        }
        // A Składy list edit refreshes the lineup. Class edits keep the original snapshot.
        var refresh = !before.Guest && finalDivision.Realized &&
            !finalDivision.Teams.Any(team => team.ParticipantIds.Contains(participantId)) &&
            RequireFinal<ScopeValue>(GroupTargets.Group(GroupTargets.Scope, groupId), "division edit").Tool == "sklady";
        bool Retained(Guid id)
        {
            if (before.Guest)
            {
                return !FinalSession(groupId, "division edit").Absent.Contains(id);
            }
            if (!refresh)
            {
                return true;
            }
            var attendance = FinalSession(groupId, "division edit");
            return !attendance.Absent.Contains(id) &&
                (attendance.Guests.Contains(id) || FinalMembership(groupId, "division edit").Set.Contains(id));
        }
        if (!finalDivision.Realized || finalDivision.Mode != oldDivision.Mode ||
            (!refresh && !before.Guest && finalDivision.Value != oldDivision.Value) ||
            finalDivision.Teams.Length != oldDivision.Teams.Length)
        {
            Invalid();
        }
        for (var i = 0; i < oldDivision.Teams.Length; i++)
        {
            var oldTeam = oldDivision.Teams[i];
            var finalTeam = finalDivision.Teams[i];
            var kept = oldTeam.ParticipantIds.Where(Retained).ToArray();
            if (finalTeam.TeamId != oldTeam.TeamId ||
                (!refresh && !before.Guest && finalTeam.ParticipantIds.Length != kept.Length) ||
                !finalTeam.ParticipantIds.Take(kept.Length).SequenceEqual(kept))
            {
                Invalid();
            }
        }
        var expectedPins = oldDivision.Pins.Where(id =>
            Retained(id) && _changes.GetValueOrDefault(GroupTargets.ProfileOf(groupId, id))?.IsRemove != true).ToArray();
        if (!finalDivision.Pins.SequenceEqual(expectedPins))
        {
            Invalid();
        }
        if (refresh)
        {
            return;
        }
        var captured = finalDivision.Captured?.FirstOrDefault(entry => entry.ParticipantId == participantId);
        if (captured is null ||
            captured.DisplayName != before.DisplayName || captured.Label != before.Label)
        {
            Invalid();
        }
    }

    private void ValidateProfile(ParsedMutation change)
    {
        var groupId = GroupTargets.GroupId(change.Target);
        var participantId = GroupTargets.ParticipantId(change.Target);
        var before = Current(change.Target, "profile edit") as ProfileValue;
        var guestBefore = before?.Guest;
        if (!change.IsRemove)
        {
            var next = (ProfileValue)change.Value!;
            if (before is not null && before.Label != next.Label)
            {
                Invalid();
            }
            if (before is null)
            {
                if (!_addedProfileLabels.TryGetValue(groupId, out var additions))
                {
                    additions = [];
                    _addedProfileLabels[groupId] = additions;
                }
                if (additions.ContainsKey(next.Label))
                {
                    Invalid();
                }
                additions[next.Label] = participantId;
            }
        }
        var finalProfile = Final(change.Target, "profile edit") as ProfileValue;
        var guestAfter = finalProfile?.Guest;
        var roleChanged = guestBefore != guestAfter;
        var needsSession = guestBefore == true || guestAfter == true || roleChanged;
        if (needsSession)
        {
            RequireGuarded(GroupTargets.Group(GroupTargets.Session, groupId), "guest profile edit");
        }
        var membership = FinalMembership(groupId, "profile edit");
        (Guid[] GuestIds, HashSet<Guid> Absent, HashSet<Guid> Guests)? session =
            needsSession ? FinalSession(groupId, "profile edit") : null;
        var remainsMember = membership.Set.Contains(participantId);
        var remainsGuest = session is not null && session.Value.Guests.Contains(participantId);
        if (finalProfile is null)
        {
            if (remainsMember || remainsGuest)
            {
                Invalid();
            }
            if (before is not null)
            {
                ValidateProfileRemoval(groupId, participantId, before);
                ValidateDivisionProfileRemoval(groupId, participantId, before);
            }
            return;
        }
        if (!finalProfile.Guest)
        {
            if (!remainsMember || remainsGuest)
            {
                Invalid();
            }
            return;
        }
        if (!remainsGuest || remainsMember)
        {
            Invalid();
        }
    }

    private void ValidateDraw(ParsedMutation change)
    {
        var groupId = GroupTargets.GroupId(change.Target);
        var draw = (DrawValue)change.Value!;
        if (!draw.Realized)
        {
            return;
        }
        var scope = ScopeOwner(RequireFinal<ScopeValue>(
            GroupTargets.Group(GroupTargets.Scope, groupId), "group scope"));
        if (scope.Scope != "class" && scope.Tool != "losik")
        {
            Invalid();
        }
        var oldDraw = Current(change.Target, "draw realization") as DrawValue;
        if (draw.DrawnIds is not null)
        {
            var previous = oldDraw?.Realized == true
                ? oldDraw.DrawnIds?.ToHashSet() ?? new HashSet<Guid>()
                : new HashSet<Guid>();
            var members = FinalMembership(groupId, "draw progress");
            var session = FinalSession(groupId, "draw progress");
            var guests = session.Guests;
            foreach (var id in draw.DrawnIds)
            {
                if (!previous.Contains(id) && !guests.Contains(id) &&
                    (!members.Set.Contains(id) || session.Absent.Contains(id)))
                {
                    Invalid();
                }
            }
        }
        var sameOutcome = oldDraw?.Realized == true && oldDraw.WinnerId == draw.WinnerId &&
            oldDraw.Queue.SequenceEqual(draw.Queue);
        if (!sameOutcome)
        {
            var membership = FinalMembership(groupId, "draw realization");
            var session = FinalSession(groupId, "draw realization");
            var eligible = membership.Ids.Where(id => !session.Absent.Contains(id)).ToHashSet();
            foreach (var guest in session.GuestIds)
            {
                eligible.Add(guest);
            }
            var captured = draw.Captured?.Select(c => c.ParticipantId).ToHashSet() ?? [];
            if (draw.WinnerId is { } winner && !eligible.Contains(winner) &&
                !(oldDraw?.WinnerId == winner && captured.Contains(winner)))
            {
                Invalid();
            }
            var previousQueue = oldDraw?.Queue.ToHashSet() ?? [];
            foreach (var queued in draw.Queue)
            {
                if (!eligible.Contains(queued) && !(previousQueue.Contains(queued) && captured.Contains(queued)))
                {
                    Invalid();
                }
            }
        }
        ValidateCaptures(groupId, draw, oldDraw, isDivision: false);
    }

    private void ValidateDivision(ParsedMutation change)
    {
        var groupId = GroupTargets.GroupId(change.Target);
        var division = (DivisionValue)change.Value!;
        if (!division.Realized)
        {
            return;
        }
        var scope = ScopeOwner(RequireFinal<ScopeValue>(
            GroupTargets.Group(GroupTargets.Scope, groupId), "group scope"));
        if (scope.Scope != "class" && scope.Tool != "sklady")
        {
            Invalid();
        }
        var oldDivision = Current(change.Target, "division realization") as DivisionValue;
        ValidateCaptures(groupId, division, oldDivision, isDivision: true);
        var session = FinalSession(groupId, "division assignment");
        var previous = oldDivision?.Realized == true ? oldDivision : null;
        var oldTeams = previous?.Teams.ToDictionary(t => t.TeamId, t => t.ParticipantIds.ToHashSet()) ??
            new Dictionary<Guid, HashSet<Guid>>();
        var removed = division.Captured?.Select(c => c.ParticipantId).ToHashSet() ?? [];
        foreach (var team in division.Teams)
        {
            oldTeams.TryGetValue(team.TeamId, out var oldIds);
            foreach (var id in team.ParticipantIds)
            {
                if ((session.Absent.Contains(id) || removed.Contains(id)) &&
                    !(oldIds?.Contains(id) ?? false))
                {
                    Invalid();
                }
            }
        }
        foreach (var id in division.Pins)
        {
            if (session.Absent.Contains(id) && !(previous?.Pins.Contains(id) ?? false))
            {
                Invalid();
            }
        }
    }

    private void ValidateCaptures(Guid groupId, object result, object? previousResult, bool isDivision)
    {
        var membership = FinalMembership(groupId, "captured profiles");
        var session = FinalSession(groupId, "captured profiles");
        var live = membership.Ids.Concat(session.GuestIds).ToHashSet();
        HashSet<Guid> references;
        CapturedValue[]? captures;
        if (isDivision)
        {
            var division = (DivisionValue)result;
            references = division.Teams.SelectMany(t => t.ParticipantIds).ToHashSet();
            captures = division.Captured;
        }
        else
        {
            var draw = (DrawValue)result;
            references = DrawReferences(draw).ToHashSet();
            captures = draw.Captured;
        }
        var oldCaptures = previousResult switch
        {
            DrawValue draw when draw.Realized => (draw.Captured ?? []).ToDictionary(c => c.ParticipantId),
            DivisionValue division when division.Realized =>
                (division.Captured ?? []).ToDictionary(c => c.ParticipantId),
            _ => new Dictionary<Guid, CapturedValue>(),
        };
        var captureMap = (captures ?? []).ToDictionary(c => c.ParticipantId);
        foreach (var entry in captures ?? [])
        {
            var participantId = entry.ParticipantId;
            if (!references.Contains(participantId) || live.Contains(participantId))
            {
                Invalid();
            }
            var profileTarget = GroupTargets.ProfileOf(groupId, participantId);
            CapturedValue? expected = null;
            if (_changes.TryGetValue(profileTarget, out var profileChange))
            {
                if (!profileChange.IsRemove)
                {
                    Invalid();
                }
                var current = Current(profileTarget, "captured profiles") as ProfileValue;
                if (current is not null)
                {
                    expected = new CapturedValue(participantId, current.DisplayName, current.Label, current.Guest);
                }
            }
            if (expected is null)
            {
                if (!oldCaptures.TryGetValue(participantId, out var old))
                {
                    Invalid();
                }
                expected = old;
            }
            if (entry.DisplayName != expected.DisplayName || entry.Label != expected.Label ||
                (isDivision && entry.Guest != expected.Guest))
            {
                Invalid();
            }
        }
        foreach (var participantId in references)
        {
            if (!live.Contains(participantId) && !captureMap.ContainsKey(participantId))
            {
                Invalid();
            }
        }
    }

    private void ValidateArrangement(ParsedMutation change)
    {
        if (change.Expected != "absent")
        {
            Invalid();
        }
        var arrangement = (ArrangementValue)change.Value!;
        var sourceDivisionTarget = GroupTargets.Group(GroupTargets.Division, arrangement.SourceGroupId);
        var source = Current(sourceDivisionTarget, "saved arrangement") as DivisionValue;
        var lifecycle = Current(GroupTargets.Group(GroupTargets.Lifecycle, arrangement.SourceGroupId),
            "saved arrangement") as LifecycleValue;
        if (lifecycle?.State != "active" || !DivisionEquals(source, arrangement.Division))
        {
            Invalid();
        }
        foreach (var person in arrangement.People)
        {
            var current = Current(GroupTargets.ProfileOf(arrangement.SourceGroupId, person.ParticipantId),
                "saved arrangement") as ProfileValue;
            if (current is null || current.DisplayName != person.DisplayName ||
                current.Label != person.Label || current.Guest != person.Guest)
            {
                Invalid();
            }
        }
    }

    private void ValidateFinalGraph()
    {
        foreach (var change in _changes.Values)
        {
            if (change.IsRemove)
            {
                continue;
            }
            foreach (var dependency in RequiredReadRefs(change.Target))
            {
                if (Final(dependency, "final graph") is null)
                {
                    Invalid();
                }
            }
        }
    }

    private void ValidateQuickLinks()
    {
        Target? slot = null;
        foreach (var change in _changes.Values)
        {
            if (change.Target.Kind != GroupTargets.Quick)
            {
                continue;
            }
            if (slot is not null)
            {
                Invalid();
            }
            slot = change.Target;
        }
        var beforeDefined = false;
        Guid? before = null;
        Guid? after = null;
        Guid? retained = null;
        if (slot is not null)
        {
            var current = Current(slot, "quick slot") as QuickValue;
            if (current is not null)
            {
                beforeDefined = true;
                before = current.GroupId;
            }
            if (!beforeDefined)
            {
                Invalid();
            }
            after = RequireFinal<QuickValue>(slot, "quick slot").GroupId;
            if (before == after)
            {
                Invalid();
            }
            if (before is not null)
            {
                var scopeTarget = GroupTargets.Group(GroupTargets.Scope, before.Value);
                var scope = Current(scopeTarget, "previous quick group") as ScopeValue;
                if (scope?.Scope != "quick" || scope.Tool != slot.Id)
                {
                    Invalid();
                }
                var next = Final(scopeTarget, "previous quick group") as ScopeValue;
                if (next?.Scope == "quick")
                {
                    Invalid();
                }
                if (next is not null && slot.Id == "ocenomat")
                {
                    retained = before;
                }
            }
            if (after is not null)
            {
                var scopeTarget = GroupTargets.Group(GroupTargets.Scope, after.Value);
                if (!(_changes.TryGetValue(scopeTarget, out var scopeChange) && !scopeChange.IsRemove &&
                    scopeChange.Expected == "absent"))
                {
                    Invalid();
                }
                var scope = RequireFinal<ScopeValue>(scopeTarget, "new quick group");
                if (scope.Scope != "quick" || scope.Tool != slot.Id)
                {
                    Invalid();
                }
            }
        }
        ValidateQuickAttachments(slot, after ?? retained);
        foreach (var change in _changes.Values)
        {
            var target = change.Target;
            if (target.Kind == GroupTargets.Quick)
            {
                continue;
            }
            if (slot is not null && (!GroupTargets.HasGroupOwner(target) ||
                (GroupTargets.GroupId(target) != before && GroupTargets.GroupId(target) != after)))
            {
                Invalid();
            }
            if (target.Kind != GroupTargets.Scope)
            {
                continue;
            }
            var previous = Current(target, "previous group scope") as ScopeValue;
            var next = Final(target, "new group scope") as ScopeValue;
            if (previous?.Scope == "quick" &&
                (slot is null || slot.Id != previous.Tool || before != GroupTargets.GroupId(target)))
            {
                Invalid();
            }
            if (next?.Scope == "quick" &&
                (slot is null || slot.Id != next.Tool || after != GroupTargets.GroupId(target)))
            {
                Invalid();
            }
        }
    }

    private void ValidateQuickAttachments(Target? slot, Guid? after)
    {
        if (slot is null)
        {
            return;
        }
        var attached = false;
        foreach (var change in _edit.Changes.Values)
        {
            var target = change.Target;
            if (GroupTargets.IsOwn(target.Kind))
            {
                continue;
            }
            if (!attached && after is { } groupId && change.Value is { } value)
            {
                attached = (slot.Id, target.Kind) switch
                {
                    ("gramy", "game") => IsAttachedGame(target, value, groupId),
                    ("ocenomat", "cabinet") => IsAttachedCabinet(target, value, groupId),
                    _ => false,
                };
                if (attached)
                {
                    continue;
                }
            }
            Invalid();
        }
    }

    private static bool IsAttachedGame(Target target, JsonElement value, Guid after)
    {
        if (target.Child.Length != 0 || value.ValueKind != JsonValueKind.Object)
        {
            return false;
        }
        var game = GameWireParser.Parse(value, target.Id, "game");
        return game.Data.Stage == "setup" && game.Roster?.ClassId == after.ToString("D");
    }

    private static bool IsAttachedCabinet(Target target, JsonElement value, Guid after)
    {
        _ = CabinetValues.ValidateTarget(target);
        var cabinet = CabinetValues.ParseCabinet(value, target.Id, "cabinet");
        return cabinet.Session?.RosterKey == "class:" + after.ToString("D");
    }

    private void ValidateGroupDeletion()
    {
        var scopeRemovals = _changes.Values.Where(change =>
            change.IsRemove && change.Target.Kind == GroupTargets.Scope).ToArray();
        if (scopeRemovals.Length == 0)
        {
            return;
        }
        if (scopeRemovals.Length > 1)
        {
            Invalid();
        }
        var scopeRemoval = scopeRemovals[0];
        var groupId = GroupTargets.GroupId(scopeRemoval.Target);
        var currentScope = Current(scopeRemoval.Target, "deletion scope") as ScopeValue;
        if (currentScope is null)
        {
            Invalid();
        }
        var oldScope = ScopeOwner(currentScope);
        var membershipTarget = GroupTargets.Group(GroupTargets.Membership, groupId);
        var sessionTarget = GroupTargets.Group(GroupTargets.Session, groupId);
        if (!Guarded(membershipTarget) || !Guarded(sessionTarget))
        {
            Invalid();
        }
        var oldMembership = Current(membershipTarget, "group deletion") as MembershipValue;
        var oldSession = Current(sessionTarget, "group deletion") as SessionValue;
        if (oldMembership is null || oldSession is null)
        {
            Invalid();
        }
        var required = new List<Target> { GroupTargets.Group(GroupTargets.Scope, groupId) };
        required.AddRange(GroupTargets.CoreKinds.Select(kind => GroupTargets.Group(kind, groupId)));
        foreach (var participantId in oldMembership.ParticipantIds.Concat(oldSession.GuestIds).Distinct())
        {
            required.Add(GroupTargets.ProfileOf(groupId, participantId));
        }
        var requiredSet = required.ToHashSet();
        foreach (var reference in required)
        {
            if (!(_changes.TryGetValue(reference, out var change) && change.IsRemove))
            {
                Invalid();
            }
        }
        foreach (var raw in _edit.Changes.Values)
        {
            var target = raw.Target;
            if (GroupTargets.HasGroupOwner(target) && GroupTargets.GroupId(target) == groupId)
            {
                if (!requiredSet.Contains(target) ||
                    !(_changes.TryGetValue(target, out var own) && own.IsRemove))
                {
                    Invalid();
                }
            }
            if (target.Kind is "timer" or GroupTargets.Arrangement ||
                ((target.Kind is "game" or "cabinet") && oldScope.Scope != "quick") ||
                target.Kind is "play" or "schedule" or "occupancy" or "score")
            {
                Invalid();
            }
        }
        var newGroupIds = new HashSet<Guid>();
        foreach (var change in _changes.Values)
        {
            if (GroupTargets.HasGroupOwner(change.Target) &&
                GroupTargets.GroupId(change.Target) != groupId &&
                !change.IsRemove && change.Expected == "absent")
            {
                newGroupIds.Add(GroupTargets.GroupId(change.Target));
            }
        }
        var quickChanges = _changes.Values.Where(change =>
            change.Target.Kind == GroupTargets.Quick).ToArray();
        if (oldScope.Scope == "quick")
        {
            var tool = oldScope.Tool;
            if (tool is null || quickChanges.Length != 1 || quickChanges[0].Target.Id != tool)
            {
                Invalid();
            }
            var quickChange = quickChanges[0];
            if (quickChange.IsRemove)
            {
                Invalid();
            }
            var nextGroupId = ((QuickValue)quickChange.Value!).GroupId;
            if (nextGroupId is null)
            {
                if (newGroupIds.Count > 0)
                {
                    Invalid();
                }
            }
            else if (newGroupIds.Count != 1 || !newGroupIds.Contains(nextGroupId.Value))
            {
                Invalid();
            }
        }
        else if (quickChanges.Length > 0 || newGroupIds.Count > 0)
        {
            Invalid();
        }
        foreach (var change in _changes.Values)
        {
            var target = change.Target;
            if (!GroupTargets.HasGroupOwner(target))
            {
                continue;
            }
            var changedGroup = GroupTargets.GroupId(target);
            if (changedGroup == groupId)
            {
                continue;
            }
            if (!newGroupIds.Contains(changedGroup))
            {
                Invalid();
            }
            if (change.IsRemove || change.Expected != "absent")
            {
                Invalid();
            }
        }
    }

    private static IEnumerable<Guid> DrawReferences(DrawValue draw)
    {
        var references = draw.Queue.AsEnumerable();
        if (draw.WinnerId is not null)
        {
            references = references.Append(draw.WinnerId.Value);
        }
        return references;
    }

    private static bool DivisionEquals(DivisionValue? left, DivisionValue right)
    {
        if (left is null || left.Realized != right.Realized)
        {
            return false;
        }
        if (!left.Realized)
        {
            return left.Mode == right.Mode && left.Count == right.Count && left.Size == right.Size;
        }
        if (left.Mode != right.Mode || left.Value != right.Value ||
            left.Count != right.Count || left.Size != right.Size ||
            left.Pins.Length != right.Pins.Length || !left.Pins.SequenceEqual(right.Pins) ||
            left.Teams.Length != right.Teams.Length ||
            (left.Captured is null) != (right.Captured is null))
        {
            return false;
        }
        for (var i = 0; i < left.Teams.Length; i++)
        {
            var a = left.Teams[i];
            var b = right.Teams[i];
            if (a.TeamId != b.TeamId || !a.ParticipantIds.SequenceEqual(b.ParticipantIds) ||
                a.Name != b.Name || a.Color != b.Color)
            {
                return false;
            }
        }
        if (left.Captured is null || right.Captured is null)
        {
            return true;
        }
        if (left.Captured.Length != right.Captured.Length)
        {
            return false;
        }
        for (var i = 0; i < left.Captured.Length; i++)
        {
            var a = left.Captured[i];
            var b = right.Captured[i];
            if (a.ParticipantId != b.ParticipantId || a.DisplayName != b.DisplayName ||
                a.Label != b.Label || a.Guest != b.Guest)
            {
                return false;
            }
        }
        return true;
    }

    private static IEnumerable<Target> RequiredReadRefs(Target target)
    {
        if (!GroupTargets.HasGroupOwner(target))
        {
            return [];
        }
        var groupId = GroupTargets.GroupId(target);
        return RecordDependencies.For(target.Kind)
            .Select(kind => GroupTargets.Group(kind, groupId));
    }
}
