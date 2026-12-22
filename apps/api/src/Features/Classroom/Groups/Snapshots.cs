using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

internal static class GroupScopes
{
    internal static string Scope(Guid groupId) => $"group-scope:{groupId:D}";
    internal static string Lifecycle(Guid groupId) => $"group-lifecycle:{groupId:D}";
    internal static string Name(Guid groupId) => $"group-name:{groupId:D}";
    internal static string Membership(Guid groupId) => $"group-membership:{groupId:D}";
    internal static string Order(Guid groupId) => $"group-order:{groupId:D}";
    internal static string Session(Guid groupId) => $"group-session:{groupId:D}";
    internal static string Profile(Guid groupId, Guid participantId) =>
        $"group-profile:{groupId:D}:{participantId:D}";
    internal static string Quick(string tool) => $"quick:{tool}";
    internal static string Draw(Guid groupId) => $"group-draw:{groupId:D}";
    internal static string DrawCapture(Guid groupId, Guid participantId) =>
        $"group-draw:{groupId:D}:capture:{participantId:D}";
    internal static string Division(Guid groupId) => $"group-division:{groupId:D}";
    internal static string DivisionTeam(Guid groupId, Guid teamId) =>
        $"group-division:{groupId:D}:team:{teamId:D}";
    internal static string DivisionCapture(Guid groupId, Guid participantId) =>
        $"group-division:{groupId:D}:capture:{participantId:D}";
    internal static string Arrangement(Guid arrangementId) => $"group-arrangement:{arrangementId:D}";
    internal static string ArrangementTeam(Guid arrangementId, Guid teamId) =>
        $"group-arrangement:{arrangementId:D}:team:{teamId:D}";
    internal static string ArrangementCapture(Guid arrangementId, Guid participantId) =>
        $"group-arrangement:{arrangementId:D}:capture:{participantId:D}";
    internal static string ArrangementPerson(Guid arrangementId, Guid participantId) =>
        $"group-arrangement:{arrangementId:D}:person:{participantId:D}";
}

internal sealed class RawSnapshot
{
    public GroupScopeRow? Scope;
    public GroupLifecycleRow? Lifecycle;
    public GroupNameRow? Name;
    public GroupMembershipRow? Membership;
    public readonly List<GroupMembershipEntry> MembershipEntries = [];
    public GroupOrderRow? Order;
    public readonly List<GroupOrderEntry> OrderEntries = [];
    public GroupSessionRow? Session;
    public readonly List<GroupSessionAbsent> SessionAbsents = [];
    public readonly List<GroupSessionGuest> SessionGuests = [];
    public GroupProfileRow? Profile;
    public GroupQuickRow? Quick;
    public GroupDrawRow? Draw;
    public readonly List<GroupDrawQueue> DrawQueues = [];
    public readonly List<GroupDrawServed> DrawServed = [];
    public readonly List<GroupDrawDrawn> DrawDrawn = [];
    public readonly List<GroupDrawCapture> DrawCaptures = [];
    public GroupDivisionRow? Division;
    public readonly List<GroupDivisionTeam> DivisionTeams = [];
    public readonly List<GroupDivisionTeamMember> DivisionTeamMembers = [];
    public readonly List<GroupDivisionPin> DivisionPins = [];
    public readonly List<GroupDivisionCapture> DivisionCaptures = [];
    public GroupArrangementRow? Arrangement;
    public readonly List<GroupArrangementTeam> ArrangementTeams = [];
    public readonly List<GroupArrangementTeamMember> ArrangementTeamMembers = [];
    public readonly List<GroupArrangementPin> ArrangementPins = [];
    public readonly List<GroupArrangementCapture> ArrangementCaptures = [];
    public readonly List<GroupArrangementPerson> ArrangementPeople = [];
}

internal static class GroupSnapshots
{
    internal static async Task<RawSnapshot?> LoadAsync(KlasowniaDbContext db, Guid workspaceId, Target target,
        CancellationToken cancellationToken)
    {
        var type = target.Kind == GroupTargets.Quick ? Guid.Empty : GroupTargets.OwnerId(target);
        switch (target.Kind)
        {
            case GroupTargets.Scope:
                {
                    var row = await db.Set<GroupScopeRow>().AsNoTracking()
                        .SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId && r.GroupId == type, cancellationToken);
                    return row is null ? null : new RawSnapshot { Scope = row };
                }
            case GroupTargets.Lifecycle:
                {
                    var row = await db.Set<GroupLifecycleRow>().AsNoTracking()
                        .SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId && r.GroupId == type, cancellationToken);
                    return row is null ? null : new RawSnapshot { Lifecycle = row };
                }
            case GroupTargets.Name:
                {
                    var row = await db.Set<GroupNameRow>().AsNoTracking()
                        .SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId && r.GroupId == type, cancellationToken);
                    return row is null ? null : new RawSnapshot { Name = row };
                }
            case GroupTargets.Membership:
                {
                    var row = await db.Set<GroupMembershipRow>().AsNoTracking()
                        .SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId && r.GroupId == type, cancellationToken);
                    if (row is null)
                    {
                        return null;
                    }
                    var snapshot = new RawSnapshot { Membership = row };
                    snapshot.MembershipEntries.AddRange(await db.Set<GroupMembershipEntry>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    return snapshot;
                }
            case GroupTargets.Order:
                {
                    var row = await db.Set<GroupOrderRow>().AsNoTracking()
                        .SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId && r.GroupId == type, cancellationToken);
                    if (row is null)
                    {
                        return null;
                    }
                    var snapshot = new RawSnapshot { Order = row };
                    snapshot.OrderEntries.AddRange(await db.Set<GroupOrderEntry>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    return snapshot;
                }
            case GroupTargets.Session:
                {
                    var row = await db.Set<GroupSessionRow>().AsNoTracking()
                        .SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId && r.GroupId == type, cancellationToken);
                    if (row is null)
                    {
                        return null;
                    }
                    var snapshot = new RawSnapshot { Session = row };
                    snapshot.SessionAbsents.AddRange(await db.Set<GroupSessionAbsent>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    snapshot.SessionGuests.AddRange(await db.Set<GroupSessionGuest>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    return snapshot;
                }
            case GroupTargets.Profile:
                {
                    var participant = GroupTargets.ParticipantId(target);
                    var row = await db.Set<GroupProfileRow>().AsNoTracking()
                        .SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId && r.GroupId == type &&
                            r.ParticipantId == participant, cancellationToken);
                    return row is null ? null : new RawSnapshot { Profile = row };
                }
            case GroupTargets.Quick:
                {
                    var tool = target.Id;
                    var row = await db.Set<GroupQuickRow>().AsNoTracking()
                        .SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId && r.Tool == tool, cancellationToken);
                    return row is null ? null : new RawSnapshot { Quick = row };
                }
            case GroupTargets.Draw:
                {
                    var row = await db.Set<GroupDrawRow>().AsNoTracking()
                        .SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId && r.GroupId == type, cancellationToken);
                    if (row is null)
                    {
                        return null;
                    }
                    var snapshot = new RawSnapshot { Draw = row };
                    snapshot.DrawQueues.AddRange(await db.Set<GroupDrawQueue>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    snapshot.DrawServed.AddRange(await db.Set<GroupDrawServed>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    snapshot.DrawDrawn.AddRange(await db.Set<GroupDrawDrawn>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    snapshot.DrawCaptures.AddRange(await db.Set<GroupDrawCapture>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    return snapshot;
                }
            case GroupTargets.Division:
                {
                    var row = await db.Set<GroupDivisionRow>().AsNoTracking()
                        .SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId && r.GroupId == type, cancellationToken);
                    if (row is null)
                    {
                        return null;
                    }
                    var snapshot = new RawSnapshot { Division = row };
                    snapshot.DivisionTeams.AddRange(await db.Set<GroupDivisionTeam>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    snapshot.DivisionTeamMembers.AddRange(await db.Set<GroupDivisionTeamMember>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    snapshot.DivisionPins.AddRange(await db.Set<GroupDivisionPin>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    snapshot.DivisionCaptures.AddRange(await db.Set<GroupDivisionCapture>().AsNoTracking()
                        .Where(r => r.WorkspaceId == workspaceId && r.GroupId == type)
                        .OrderBy(r => r.Position).ToListAsync(cancellationToken));
                    return snapshot;
                }
            case GroupTargets.Arrangement:
                return await LoadArrangementAsync(db, workspaceId, type, cancellationToken);
            default:
                return null;
        }
    }

    private static async Task<RawSnapshot?> LoadArrangementAsync(KlasowniaDbContext db, Guid workspaceId,
        Guid arrangementId, CancellationToken cancellationToken)
    {
        var row = await db.Set<GroupArrangementRow>().AsNoTracking()
            .SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId,
                cancellationToken);
        if (row is null)
        {
            return null;
        }
        var snapshot = new RawSnapshot { Arrangement = row };
        snapshot.ArrangementTeams.AddRange(await db.Set<GroupArrangementTeam>().AsNoTracking()
            .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId)
            .OrderBy(r => r.Position).ToListAsync(cancellationToken));
        snapshot.ArrangementTeamMembers.AddRange(await db.Set<GroupArrangementTeamMember>().AsNoTracking()
            .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId)
            .OrderBy(r => r.Position).ToListAsync(cancellationToken));
        snapshot.ArrangementPins.AddRange(await db.Set<GroupArrangementPin>().AsNoTracking()
            .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId)
            .OrderBy(r => r.Position).ToListAsync(cancellationToken));
        snapshot.ArrangementCaptures.AddRange(await db.Set<GroupArrangementCapture>().AsNoTracking()
            .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId)
            .OrderBy(r => r.Position).ToListAsync(cancellationToken));
        snapshot.ArrangementPeople.AddRange(await db.Set<GroupArrangementPerson>().AsNoTracking()
            .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId)
            .OrderBy(r => r.Position).ToListAsync(cancellationToken));
        return snapshot;
    }

    internal static object Build(Target target, RawSnapshot snapshot, RowProtector protector)
    {
        var groupId = target.Kind == GroupTargets.Quick ? Guid.Empty : GroupTargets.OwnerId(target);
        switch (target.Kind)
        {
            case GroupTargets.Scope:
                return new ScopeValue(snapshot.Scope!.Scope, snapshot.Scope.Tool);
            case GroupTargets.Lifecycle:
                return new LifecycleValue(snapshot.Lifecycle!.State);
            case GroupTargets.Name:
                {
                    var row = snapshot.Name!;
                    var name = row.NameCipher is null
                        ? null
                        : protector.For(GroupScopes.Name(groupId)).Read("name", row.NameCipher);
                    return new NameValue(name);
                }
            case GroupTargets.Membership:
                return new MembershipValue(snapshot.MembershipEntries
                    .Select(r => r.ParticipantId).ToArray());
            case GroupTargets.Order:
                return new OrderValue(snapshot.OrderEntries.Select(r => r.ParticipantId).ToArray());
            case GroupTargets.Session:
                return new SessionValue(
                    snapshot.SessionAbsents.Select(r => r.ParticipantId).ToArray(),
                    snapshot.SessionGuests.Select(r => r.ParticipantId).ToArray());
            case GroupTargets.Profile:
                {
                    var row = snapshot.Profile!;
                    var participant = GroupTargets.ParticipantId(target);
                    var displayName = protector.For(GroupScopes.Profile(groupId, participant))
                        .Read("display-name", row.DisplayNameCipher);
                    return new ProfileValue(displayName, row.Label, row.Guest);
                }
            case GroupTargets.Quick:
                return new QuickValue(snapshot.Quick!.GroupId);
            case GroupTargets.Draw:
                return BuildDraw(snapshot, groupId, protector);
            case GroupTargets.Division:
                return BuildDivision(snapshot, groupId, protector);
            case GroupTargets.Arrangement:
                return BuildArrangement(snapshot, groupId, protector);
            default:
                throw new InvalidEditException();
        }
    }

    private static DrawValue BuildDraw(RawSnapshot snapshot, Guid groupId, RowProtector protector)
    {
        var row = snapshot.Draw!;
        if (row.Status == "empty")
        {
            return new DrawValue("empty", null, [], 0, null, null, null, null);
        }
        if (row.Status != "realized" || row.NoRepeat is null)
        {
            throw new InvalidEditException();
        }
        var queue = snapshot.DrawQueues.OrderBy(r => r.Position).Select(r => r.ParticipantId).ToArray();
        var served = row.ServedPresent
            ? snapshot.DrawServed.OrderBy(r => r.Position).Select(r => r.ParticipantId).ToArray()
            : null;
        var drawn = row.DrawnIdsPresent
            ? snapshot.DrawDrawn.OrderBy(r => r.Position).Select(r => r.ParticipantId).ToArray()
            : null;
        var captured = row.CapturedPresent
            ? snapshot.DrawCaptures.OrderBy(r => r.Position).Select(r =>
            {
                var displayName = protector.For(GroupScopes.DrawCapture(groupId, r.ParticipantId))
                    .Read("display-name", r.DisplayNameCipher);
                return new CapturedValue(r.ParticipantId, displayName, r.Label, null);
            }).ToArray()
            : null;
        return new DrawValue("realized", row.WinnerId, queue, row.NoRepeat.Value, row.Mode,
            served, captured, drawn);
    }

    private static DivisionValue BuildDivision(RawSnapshot snapshot, Guid groupId, RowProtector protector)
    {
        var row = snapshot.Division!;
        if (row.Status == "empty")
        {
            return new DivisionValue(false, row.Mode, null, row.Count, row.Size, [], [], null);
        }
        if (row.Status != "realized" || row.Mode is null || row.Value is null)
        {
            throw new InvalidEditException();
        }
        var members = snapshot.DivisionTeamMembers.OrderBy(r => r.Position)
            .ToLookup(r => r.TeamId, r => r.ParticipantId);
        var teams = snapshot.DivisionTeams.OrderBy(r => r.Position).Select(team =>
        {
            string? name = null;
            if (team.NamePresent)
            {
                if (team.NameCipher is null)
                {
                    throw new InvalidEditException();
                }
                name = protector.For(GroupScopes.DivisionTeam(groupId, team.TeamId))
                    .Read("name", team.NameCipher);
            }
            return new DivisionTeamValue(team.TeamId, members[team.TeamId].ToArray(), name, team.Color);
        }).ToArray();
        var pins = snapshot.DivisionPins.OrderBy(r => r.Position).Select(r => r.ParticipantId).ToArray();
        var captured = row.CapturedPresent
            ? snapshot.DivisionCaptures.OrderBy(r => r.Position).Select(r =>
            {
                var displayName = protector.For(GroupScopes.DivisionCapture(groupId, r.ParticipantId))
                    .Read("display-name", r.DisplayNameCipher);
                return new CapturedValue(r.ParticipantId, displayName, r.Label, r.Guest);
            }).ToArray()
            : null;
        return new DivisionValue(true, row.Mode, row.Value, row.Count, row.Size, teams, pins, captured);
    }

    private static ArrangementValue BuildArrangement(RawSnapshot snapshot, Guid arrangementId,
        RowProtector protector)
    {
        var row = snapshot.Arrangement!;
        var name = protector.For(GroupScopes.Arrangement(arrangementId)).Read("name", row.NameCipher);
        var members = snapshot.ArrangementTeamMembers.OrderBy(r => r.Position)
            .ToLookup(r => r.TeamId, r => r.ParticipantId);
        var teams = snapshot.ArrangementTeams.OrderBy(r => r.Position).Select(team =>
        {
            string? teamName = null;
            if (team.NamePresent)
            {
                if (team.NameCipher is null)
                {
                    throw new InvalidEditException();
                }
                teamName = protector.For(GroupScopes.ArrangementTeam(arrangementId, team.TeamId))
                    .Read("name", team.NameCipher);
            }
            return new DivisionTeamValue(team.TeamId, members[team.TeamId].ToArray(), teamName, team.Color);
        }).ToArray();
        var pins = snapshot.ArrangementPins.OrderBy(r => r.Position).Select(r => r.ParticipantId).ToArray();
        var captured = row.CapturedPresent
            ? snapshot.ArrangementCaptures.OrderBy(r => r.Position).Select(r =>
            {
                var displayName = protector.For(GroupScopes.ArrangementCapture(arrangementId, r.ParticipantId))
                    .Read("display-name", r.DisplayNameCipher);
                return new CapturedValue(r.ParticipantId, displayName, r.Label, r.Guest);
            }).ToArray()
            : null;
        var people = snapshot.ArrangementPeople.OrderBy(r => r.Position).Select(r =>
        {
            var displayName = protector.For(GroupScopes.ArrangementPerson(arrangementId, r.ParticipantId))
                .Read("display-name", r.DisplayNameCipher);
            return new ArrangementPersonValue(r.ParticipantId, displayName, r.Label, r.Guest);
        }).ToArray();
        var division = new DivisionValue(true, row.Mode, row.Value, row.Count, row.Size,
            teams, pins, captured);
        return new ArrangementValue(name, row.SourceGroupId, division, people);
    }
}
