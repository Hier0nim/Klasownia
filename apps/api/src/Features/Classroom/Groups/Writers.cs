using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

internal sealed class GroupWriter(KlasowniaDbContext db, RowProtector protector, Guid workspaceId,
    CancellationToken token)
{
    internal async Task ApplyAsync(ParsedMutation change)
    {
        if (change.IsRemove)
        {
            await RemoveAsync(change.Target);
            return;
        }
        switch (change.Target.Kind)
        {
            case GroupTargets.Scope:
                await WriteScopeAsync(change.Target, (ScopeValue)change.Value!);
                break;
            case GroupTargets.Lifecycle:
                await WriteLifecycleAsync(change.Target, (LifecycleValue)change.Value!);
                break;
            case GroupTargets.Name:
                await WriteNameAsync(change.Target, (NameValue)change.Value!);
                break;
            case GroupTargets.Membership:
                await WriteMembershipAsync(change.Target, (MembershipValue)change.Value!);
                break;
            case GroupTargets.Order:
                await WriteOrderAsync(change.Target, (OrderValue)change.Value!);
                break;
            case GroupTargets.Session:
                await WriteSessionAsync(change.Target, (SessionValue)change.Value!);
                break;
            case GroupTargets.Profile:
                await WriteProfileAsync(change.Target, (ProfileValue)change.Value!, change.Expected == "absent");
                break;
            case GroupTargets.Quick:
                await WriteQuickAsync(change.Target, (QuickValue)change.Value!);
                break;
            case GroupTargets.Draw:
                await WriteDrawAsync(change.Target, (DrawValue)change.Value!);
                break;
            case GroupTargets.Division:
                await WriteDivisionAsync(change.Target, (DivisionValue)change.Value!);
                break;
            case GroupTargets.Arrangement:
                await WriteArrangementAsync(change.Target, (ArrangementValue)change.Value!);
                break;
            default:
                throw new InvalidEditException();
        }
    }

    private async Task WriteScopeAsync(Target target, ScopeValue value)
    {
        var groupId = GroupTargets.GroupId(target);
        var row = await db.Set<GroupScopeRow>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
        if (row is null)
        {
            db.Set<GroupScopeRow>().Add(new GroupScopeRow
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                Scope = value.Scope,
                Tool = value.Tool,
            });
        }
        else
        {
            row.Scope = value.Scope;
            row.Tool = value.Tool;
        }
    }

    private async Task WriteLifecycleAsync(Target target, LifecycleValue value)
    {
        var groupId = GroupTargets.GroupId(target);
        var row = await db.Set<GroupLifecycleRow>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
        if (row is null)
        {
            db.Set<GroupLifecycleRow>().Add(new GroupLifecycleRow
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                State = value.State,
            });
        }
        else
        {
            row.State = value.State;
        }
    }

    private async Task WriteNameAsync(Target target, NameValue value)
    {
        var groupId = GroupTargets.GroupId(target);
        var cells = protector.For(GroupScopes.Name(groupId));
        var row = await db.Set<GroupNameRow>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
        if (row is null)
        {
            db.Set<GroupNameRow>().Add(new GroupNameRow
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                NameCipher = value.Name is null ? null : cells.Protect("name", value.Name),
            });
        }
        else
        {
            if (row.NameCipher is not null)
            {
                _ = cells.Read("name", row.NameCipher);
            }
            row.NameCipher = value.Name is null ? null : cells.Protect("name", value.Name);
        }
    }

    private async Task WriteMembershipAsync(Target target, MembershipValue value)
    {
        var groupId = GroupTargets.GroupId(target);
        var row = await db.Set<GroupMembershipRow>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
        if (row is null)
        {
            db.Set<GroupMembershipRow>().Add(new GroupMembershipRow
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
            });
        }
        var existing = await db.Set<GroupMembershipEntry>()
            .Where(r => r.WorkspaceId == workspaceId && r.GroupId == groupId).ToListAsync(token);
        var desired = new List<(Guid Key, Action<GroupMembershipEntry> Apply)>();
        for (var i = 0; i < value.ParticipantIds.Length; i++)
        {
            var position = i;
            desired.Add((value.ParticipantIds[i], entry => entry.Position = position));
        }
        Sync(db.Set<GroupMembershipEntry>(), existing, r => r.ParticipantId, desired,
            key => new GroupMembershipEntry
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                ParticipantId = key,
            });
    }

    private async Task WriteOrderAsync(Target target, OrderValue value)
    {
        var groupId = GroupTargets.GroupId(target);
        var row = await db.Set<GroupOrderRow>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
        if (row is null)
        {
            db.Set<GroupOrderRow>().Add(new GroupOrderRow
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
            });
        }
        var existing = await db.Set<GroupOrderEntry>()
            .Where(r => r.WorkspaceId == workspaceId && r.GroupId == groupId).ToListAsync(token);
        var desired = new List<(Guid Key, Action<GroupOrderEntry> Apply)>();
        for (var i = 0; i < value.ParticipantIds.Length; i++)
        {
            var position = i;
            desired.Add((value.ParticipantIds[i], entry => entry.Position = position));
        }
        Sync(db.Set<GroupOrderEntry>(), existing, r => r.ParticipantId, desired,
            key => new GroupOrderEntry
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                ParticipantId = key,
            });
    }

    private async Task WriteSessionAsync(Target target, SessionValue value)
    {
        var groupId = GroupTargets.GroupId(target);
        var row = await db.Set<GroupSessionRow>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
        if (row is null)
        {
            db.Set<GroupSessionRow>().Add(new GroupSessionRow
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
            });
        }
        var existingAbsent = await db.Set<GroupSessionAbsent>()
            .Where(r => r.WorkspaceId == workspaceId && r.GroupId == groupId).ToListAsync(token);
        var desiredAbsent = new List<(Guid Key, Action<GroupSessionAbsent> Apply)>();
        for (var i = 0; i < value.AbsentIds.Length; i++)
        {
            var position = i;
            desiredAbsent.Add((value.AbsentIds[i], entry => entry.Position = position));
        }
        Sync(db.Set<GroupSessionAbsent>(), existingAbsent, r => r.ParticipantId, desiredAbsent,
            key => new GroupSessionAbsent
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                ParticipantId = key,
            });
        var existingGuests = await db.Set<GroupSessionGuest>()
            .Where(r => r.WorkspaceId == workspaceId && r.GroupId == groupId).ToListAsync(token);
        var desiredGuests = new List<(Guid Key, Action<GroupSessionGuest> Apply)>();
        for (var i = 0; i < value.GuestIds.Length; i++)
        {
            var position = i;
            desiredGuests.Add((value.GuestIds[i], entry => entry.Position = position));
        }
        Sync(db.Set<GroupSessionGuest>(), existingGuests, r => r.ParticipantId, desiredGuests,
            key => new GroupSessionGuest
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                ParticipantId = key,
            });
    }

    private async Task WriteProfileAsync(Target target, ProfileValue value, bool creating)
    {
        var groupId = GroupTargets.GroupId(target);
        var participantId = GroupTargets.ParticipantId(target);
        var cells = protector.For(GroupScopes.Profile(groupId, participantId));
        var row = creating ? null : await db.Set<GroupProfileRow>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspaceId && r.GroupId == groupId && r.ParticipantId == participantId, token);
        if (row is null)
        {
            db.Set<GroupProfileRow>().Add(new GroupProfileRow
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                ParticipantId = participantId,
                DisplayNameCipher = cells.Protect("display-name", value.DisplayName),
                Label = value.Label,
                Guest = value.Guest,
            });
        }
        else
        {
            _ = cells.Read("display-name", row.DisplayNameCipher);
            row.DisplayNameCipher = cells.Protect("display-name", value.DisplayName);
            row.Label = value.Label;
            row.Guest = value.Guest;
        }
    }

    private async Task WriteQuickAsync(Target target, QuickValue value)
    {
        var row = await db.Set<GroupQuickRow>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspaceId && r.Tool == target.Id, token);
        if (row is null)
        {
            db.Set<GroupQuickRow>().Add(new GroupQuickRow
            {
                WorkspaceId = workspaceId,
                Tool = target.Id,
                GroupId = value.GroupId,
            });
        }
        else
        {
            row.GroupId = value.GroupId;
        }
    }

    private async Task WriteDrawAsync(Target target, DrawValue value)
    {
        var groupId = GroupTargets.GroupId(target);
        var row = await db.Set<GroupDrawRow>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
        if (row is null)
        {
            row = new GroupDrawRow { WorkspaceId = workspaceId, GroupId = groupId };
            db.Set<GroupDrawRow>().Add(row);
        }
        var existingCaptures = await db.Set<GroupDrawCapture>()
            .Where(r => r.WorkspaceId == workspaceId && r.GroupId == groupId).ToListAsync(token);
        foreach (var capture in existingCaptures)
        {
            _ = protector.For(GroupScopes.DrawCapture(groupId, capture.ParticipantId))
                .Read("display-name", capture.DisplayNameCipher);
        }
        row.Status = value.Realized ? "realized" : "empty";
        row.WinnerId = value.Realized ? value.WinnerId : null;
        row.NoRepeat = value.Realized ? value.NoRepeat : null;
        row.Mode = value.Realized ? value.Mode : null;
        row.ServedPresent = value.Realized && value.Served is not null;
        row.DrawnIdsPresent = value.Realized && value.DrawnIds is not null;
        row.CapturedPresent = value.Realized && value.Captured is not null;

        await SyncGroupChildListAsync<GroupDrawQueue>(groupId, r => r.ParticipantId,
            value.Realized ? value.Queue : [],
            (row, pos) => row.Position = pos,
            key => new GroupDrawQueue
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                ParticipantId = key,
            });
        await SyncGroupChildListAsync<GroupDrawServed>(groupId, r => r.ParticipantId,
            value.Realized && value.Served is not null ? value.Served : [],
            (row, pos) => row.Position = pos,
            key => new GroupDrawServed
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                ParticipantId = key,
            });
        await SyncGroupChildListAsync<GroupDrawDrawn>(groupId, r => r.ParticipantId,
            value.Realized && value.DrawnIds is not null ? value.DrawnIds : [],
            (row, pos) => row.Position = pos,
            key => new GroupDrawDrawn
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                ParticipantId = key,
            });

        var desiredCaptures = new List<(Guid Key, Action<GroupDrawCapture> Apply)>();
        if (value.Realized && value.Captured is not null)
        {
            for (var i = 0; i < value.Captured.Length; i++)
            {
                var capture = value.Captured[i];
                var position = i;
                desiredCaptures.Add((capture.ParticipantId, targetRow =>
                {
                    targetRow.Position = position;
                    targetRow.DisplayNameCipher = protector.For(
                        GroupScopes.DrawCapture(groupId, capture.ParticipantId))
                        .Protect("display-name", capture.DisplayName);
                    targetRow.Label = capture.Label;
                }
                ));
            }
        }
        Sync(db.Set<GroupDrawCapture>(), existingCaptures, r => r.ParticipantId, desiredCaptures,
            key => new GroupDrawCapture
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                ParticipantId = key,
            });
    }

    private async Task SyncGroupChildListAsync<T>(Guid groupId, Func<T, Guid> key,
        Guid[] desiredIds, Action<T, int> apply, Func<Guid, T> create) where T : class
    {
        var existing = await db.Set<T>().Where(r =>
            EF.Property<Guid>(r, "WorkspaceId") == workspaceId &&
            EF.Property<Guid>(r, "GroupId") == groupId).ToListAsync(token);
        var desired = new List<(Guid Key, Action<T> Apply)>();
        for (var i = 0; i < desiredIds.Length; i++)
        {
            var position = i;
            desired.Add((desiredIds[i], row => apply(row, position)));
        }
        Sync(db.Set<T>(), existing, key, desired, create);
    }

    private static void Sync<T>(DbSet<T> set, List<T> existing, Func<T, Guid> key,
        IReadOnlyList<(Guid Key, Action<T> Apply)> desired, Func<Guid, T> create) where T : class
    {
        var byKey = existing.ToDictionary(key);
        var used = new HashSet<Guid>();
        foreach (var (desiredKey, apply) in desired)
        {
            if (byKey.TryGetValue(desiredKey, out var row))
            {
                apply(row);
            }
            else
            {
                var created = create(desiredKey);
                apply(created);
                set.Add(created);
            }
            used.Add(desiredKey);
        }
        foreach (var row in existing)
        {
            if (!used.Contains(key(row)))
            {
                set.Remove(row);
            }
        }
    }

    private async Task WriteDivisionAsync(Target target, DivisionValue value)
    {
        var groupId = GroupTargets.GroupId(target);
        var row = await db.Set<GroupDivisionRow>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
        if (row is null)
        {
            row = new GroupDivisionRow { WorkspaceId = workspaceId, GroupId = groupId };
            db.Set<GroupDivisionRow>().Add(row);
        }
        var existingTeams = await db.Set<GroupDivisionTeam>()
            .Where(r => r.WorkspaceId == workspaceId && r.GroupId == groupId).ToListAsync(token);
        foreach (var team in existingTeams)
        {
            if (team.NameCipher is not null)
            {
                _ = protector.For(GroupScopes.DivisionTeam(groupId, team.TeamId))
                    .Read("name", team.NameCipher);
            }
        }
        var existingCaptures = await db.Set<GroupDivisionCapture>()
            .Where(r => r.WorkspaceId == workspaceId && r.GroupId == groupId).ToListAsync(token);
        foreach (var capture in existingCaptures)
        {
            _ = protector.For(GroupScopes.DivisionCapture(groupId, capture.ParticipantId))
                .Read("display-name", capture.DisplayNameCipher);
        }
        row.Status = value.Realized ? "realized" : "empty";
        row.Mode = value.Mode;
        row.Count = value.Count;
        row.Size = value.Size;
        row.Value = value.Realized ? value.Value : null;
        row.CapturedPresent = value.Realized && value.Captured is not null;

        var desiredTeams = new List<(Guid Key, Action<GroupDivisionTeam> Apply)>();
        if (value.Realized)
        {
            for (var i = 0; i < value.Teams.Length; i++)
            {
                var team = value.Teams[i];
                var position = i;
                desiredTeams.Add((team.TeamId, targetRow =>
                {
                    targetRow.Position = position;
                    targetRow.NamePresent = team.Name is not null;
                    targetRow.NameCipher = team.Name is null
                        ? null
                        : protector.For(GroupScopes.DivisionTeam(groupId, team.TeamId))
                            .Protect("name", team.Name);
                    targetRow.Color = team.Color;
                }
                ));
            }
        }
        Sync(db.Set<GroupDivisionTeam>(), existingTeams, r => r.TeamId, desiredTeams,
            key => new GroupDivisionTeam
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                TeamId = key,
            });

        var keptTeamIds = value.Realized ? value.Teams.Select(t => t.TeamId).ToHashSet() : [];
        foreach (var team in existingTeams.Where(t => !keptTeamIds.Contains(t.TeamId)))
        {
            var members = await db.Set<GroupDivisionTeamMember>()
                .Where(r => r.WorkspaceId == workspaceId && r.GroupId == groupId && r.TeamId == team.TeamId)
                .ToListAsync(token);
            db.Set<GroupDivisionTeamMember>().RemoveRange(members);
        }
        if (value.Realized)
        {
            foreach (var team in value.Teams)
            {
                var teamId = team.TeamId;
                await SyncTeamChildListAsync<GroupDivisionTeamMember>(groupId, r => r.ParticipantId,
                    team.ParticipantIds,
                    (member, pos) => member.Position = pos,
                    key => new GroupDivisionTeamMember
                    {
                        WorkspaceId = workspaceId,
                        GroupId = groupId,
                        TeamId = teamId,
                        ParticipantId = key,
                    },
                    teamId);
            }
        }

        await SyncGroupChildListAsync<GroupDivisionPin>(groupId, r => r.ParticipantId,
            value.Realized ? value.Pins : [],
            (pin, pos) => pin.Position = pos,
            key => new GroupDivisionPin
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                ParticipantId = key,
            });

        var desiredCaptures = new List<(Guid Key, Action<GroupDivisionCapture> Apply)>();
        if (value.Realized && value.Captured is not null)
        {
            for (var i = 0; i < value.Captured.Length; i++)
            {
                var capture = value.Captured[i];
                var position = i;
                desiredCaptures.Add((capture.ParticipantId, targetRow =>
                {
                    targetRow.Position = position;
                    targetRow.DisplayNameCipher = protector.For(
                        GroupScopes.DivisionCapture(groupId, capture.ParticipantId))
                        .Protect("display-name", capture.DisplayName);
                    targetRow.Label = capture.Label;
                    targetRow.Guest = capture.Guest;
                }
                ));
            }
        }
        Sync(db.Set<GroupDivisionCapture>(), existingCaptures, r => r.ParticipantId, desiredCaptures,
            key => new GroupDivisionCapture
            {
                WorkspaceId = workspaceId,
                GroupId = groupId,
                ParticipantId = key,
            });
    }

    private async Task SyncTeamChildListAsync<T>(Guid groupId, Func<T, Guid> key,
        Guid[] desiredIds, Action<T, int> apply, Func<Guid, T> create, Guid teamId) where T : class
    {
        var existing = await db.Set<T>().Where(r =>
            EF.Property<Guid>(r, "WorkspaceId") == workspaceId &&
            EF.Property<Guid>(r, "GroupId") == groupId &&
            EF.Property<Guid>(r, "TeamId") == teamId).ToListAsync(token);
        var desired = new List<(Guid Key, Action<T> Apply)>();
        for (var i = 0; i < desiredIds.Length; i++)
        {
            var position = i;
            desired.Add((desiredIds[i], row => apply(row, position)));
        }
        Sync(db.Set<T>(), existing, key, desired, create);
    }

    private async Task WriteArrangementAsync(Target target, ArrangementValue value)
    {
        var arrangementId = GroupTargets.OwnerId(target);
        var row = await db.Set<GroupArrangementRow>().SingleOrDefaultAsync(r =>
            r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId, token);
        if (row is not null)
        {
            _ = protector.For(GroupScopes.Arrangement(arrangementId)).Read("name", row.NameCipher);
        }
        else
        {
            row = new GroupArrangementRow { WorkspaceId = workspaceId, ArrangementId = arrangementId };
            db.Set<GroupArrangementRow>().Add(row);
        }
        var existingTeams = await db.Set<GroupArrangementTeam>()
            .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId).ToListAsync(token);
        foreach (var team in existingTeams)
        {
            if (team.NameCipher is not null)
            {
                _ = protector.For(GroupScopes.ArrangementTeam(arrangementId, team.TeamId))
                    .Read("name", team.NameCipher);
            }
        }
        var existingCaptures = await db.Set<GroupArrangementCapture>()
            .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId).ToListAsync(token);
        foreach (var capture in existingCaptures)
        {
            _ = protector.For(GroupScopes.ArrangementCapture(arrangementId, capture.ParticipantId))
                .Read("display-name", capture.DisplayNameCipher);
        }
        var existingPeople = await db.Set<GroupArrangementPerson>()
            .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId).ToListAsync(token);
        foreach (var person in existingPeople)
        {
            _ = protector.For(GroupScopes.ArrangementPerson(arrangementId, person.ParticipantId))
                .Read("display-name", person.DisplayNameCipher);
        }

        row.SourceGroupId = value.SourceGroupId;
        row.NameCipher = protector.For(GroupScopes.Arrangement(arrangementId)).Protect("name", value.Name);
        row.Mode = value.Division.Mode!;
        row.Value = value.Division.Value!.Value;
        row.Count = value.Division.Count;
        row.Size = value.Division.Size;
        row.CapturedPresent = value.Division.Captured is not null;

        var division = value.Division;
        var desiredTeams = new List<(Guid Key, Action<GroupArrangementTeam> Apply)>();
        for (var i = 0; i < division.Teams.Length; i++)
        {
            var team = division.Teams[i];
            var position = i;
            desiredTeams.Add((team.TeamId, targetRow =>
            {
                targetRow.Position = position;
                targetRow.NamePresent = team.Name is not null;
                targetRow.NameCipher = team.Name is null
                    ? null
                    : protector.For(GroupScopes.ArrangementTeam(arrangementId, team.TeamId))
                        .Protect("name", team.Name);
                targetRow.Color = team.Color;
            }
            ));
        }
        Sync(db.Set<GroupArrangementTeam>(), existingTeams, r => r.TeamId, desiredTeams,
            key => new GroupArrangementTeam
            {
                WorkspaceId = workspaceId,
                ArrangementId = arrangementId,
                TeamId = key,
            });
        var keptTeams = division.Teams.Select(t => t.TeamId).ToHashSet();
        foreach (var team in existingTeams.Where(t => !keptTeams.Contains(t.TeamId)))
        {
            var members = await db.Set<GroupArrangementTeamMember>()
                .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId &&
                    r.TeamId == team.TeamId).ToListAsync(token);
            db.Set<GroupArrangementTeamMember>().RemoveRange(members);
        }
        foreach (var team in division.Teams)
        {
            var teamId = team.TeamId;
            await SyncDrrListAsync<GroupArrangementTeamMember>(arrangementId, r => r.ParticipantId,
                team.ParticipantIds,
                (member, pos) => member.Position = pos,
                key => new GroupArrangementTeamMember
                {
                    WorkspaceId = workspaceId,
                    ArrangementId = arrangementId,
                    TeamId = teamId,
                    ParticipantId = key,
                }, teamId);
        }
        await SyncDrrListAsync<GroupArrangementPin>(arrangementId, r => r.ParticipantId,
            division.Pins,
            (pin, pos) => pin.Position = pos,
            key => new GroupArrangementPin
            {
                WorkspaceId = workspaceId,
                ArrangementId = arrangementId,
                ParticipantId = key,
            });
        var desiredCaptures = new List<(Guid Key, Action<GroupArrangementCapture> Apply)>();
        if (division.Captured is not null)
        {
            for (var i = 0; i < division.Captured.Length; i++)
            {
                var capture = division.Captured[i];
                var position = i;
                desiredCaptures.Add((capture.ParticipantId, targetRow =>
                {
                    targetRow.Position = position;
                    targetRow.DisplayNameCipher = protector.For(
                        GroupScopes.ArrangementCapture(arrangementId, capture.ParticipantId))
                        .Protect("display-name", capture.DisplayName);
                    targetRow.Label = capture.Label;
                    targetRow.Guest = capture.Guest;
                }
                ));
            }
        }
        Sync(db.Set<GroupArrangementCapture>(), existingCaptures, r => r.ParticipantId, desiredCaptures,
            key => new GroupArrangementCapture
            {
                WorkspaceId = workspaceId,
                ArrangementId = arrangementId,
                ParticipantId = key,
            });
        var desiredPeople = new List<(Guid Key, Action<GroupArrangementPerson> Apply)>();
        for (var i = 0; i < value.People.Length; i++)
        {
            var person = value.People[i];
            var position = i;
            desiredPeople.Add((person.ParticipantId, targetRow =>
            {
                targetRow.Position = position;
                targetRow.DisplayNameCipher = protector.For(
                    GroupScopes.ArrangementPerson(arrangementId, person.ParticipantId))
                    .Protect("display-name", person.DisplayName);
                targetRow.Label = person.Label;
                targetRow.Guest = person.Guest;
            }
            ));
        }
        Sync(db.Set<GroupArrangementPerson>(), existingPeople, r => r.ParticipantId, desiredPeople,
            key => new GroupArrangementPerson
            {
                WorkspaceId = workspaceId,
                ArrangementId = arrangementId,
                ParticipantId = key,
            });
    }

    private async Task SyncDrrListAsync<T>(Guid arrangementId, Func<T, Guid> key,
        Guid[] desiredIds, Action<T, int> apply, Func<Guid, T> create, Guid? teamId = null) where T : class
    {
        var query = db.Set<T>().Where(r => EF.Property<Guid>(r, "WorkspaceId") == workspaceId &&
            EF.Property<Guid>(r, "ArrangementId") == arrangementId);
        if (teamId is not null)
        {
            var id = teamId.Value;
            query = query.Where(r => EF.Property<Guid>(r, "TeamId") == id);
        }
        var existing = await query.ToListAsync(token);
        var desired = new List<(Guid Key, Action<T> Apply)>();
        for (var i = 0; i < desiredIds.Length; i++)
        {
            var position = i;
            desired.Add((desiredIds[i], row => apply(row, position)));
        }
        Sync(db.Set<T>(), existing, key, desired, create);
    }

    private async Task RemoveAsync(Target target)
    {
        switch (target.Kind)
        {
            case GroupTargets.Scope:
                {
                    var groupId = GroupTargets.GroupId(target);
                    var row = await db.Set<GroupScopeRow>().SingleOrDefaultAsync(r =>
                        r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
                    if (row is not null)
                    {
                        db.Set<GroupScopeRow>().Remove(row);
                    }
                    break;
                }
            case GroupTargets.Lifecycle:
                {
                    var groupId = GroupTargets.GroupId(target);
                    var row = await db.Set<GroupLifecycleRow>().SingleOrDefaultAsync(r =>
                        r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
                    if (row is not null)
                    {
                        db.Set<GroupLifecycleRow>().Remove(row);
                    }
                    break;
                }
            case GroupTargets.Name:
                {
                    var groupId = GroupTargets.GroupId(target);
                    var row = await db.Set<GroupNameRow>().SingleOrDefaultAsync(r =>
                        r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
                    if (row is not null)
                    {
                        if (row.NameCipher is not null)
                        {
                            _ = protector.For(GroupScopes.Name(groupId)).Read("name", row.NameCipher);
                        }
                        db.Set<GroupNameRow>().Remove(row);
                    }
                    break;
                }
            case GroupTargets.Membership:
                {
                    var groupId = GroupTargets.GroupId(target);
                    var row = await db.Set<GroupMembershipRow>().SingleOrDefaultAsync(r =>
                        r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
                    if (row is not null)
                    {
                        db.Set<GroupMembershipRow>().Remove(row);
                    }
                    break;
                }
            case GroupTargets.Order:
                {
                    var groupId = GroupTargets.GroupId(target);
                    var row = await db.Set<GroupOrderRow>().SingleOrDefaultAsync(r =>
                        r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
                    if (row is not null)
                    {
                        db.Set<GroupOrderRow>().Remove(row);
                    }
                    break;
                }
            case GroupTargets.Session:
                {
                    var groupId = GroupTargets.GroupId(target);
                    var row = await db.Set<GroupSessionRow>().SingleOrDefaultAsync(r =>
                        r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
                    if (row is not null)
                    {
                        db.Set<GroupSessionRow>().Remove(row);
                    }
                    break;
                }
            case GroupTargets.Profile:
                {
                    var groupId = GroupTargets.GroupId(target);
                    var participantId = GroupTargets.ParticipantId(target);
                    var row = await db.Set<GroupProfileRow>().SingleOrDefaultAsync(r =>
                        r.WorkspaceId == workspaceId && r.GroupId == groupId &&
                        r.ParticipantId == participantId, token);
                    if (row is not null)
                    {
                        _ = protector.For(GroupScopes.Profile(groupId, participantId))
                            .Read("display-name", row.DisplayNameCipher);
                        db.Set<GroupProfileRow>().Remove(row);
                    }
                    break;
                }
            case GroupTargets.Draw:
                {
                    var groupId = GroupTargets.GroupId(target);
                    var row = await db.Set<GroupDrawRow>().SingleOrDefaultAsync(r =>
                        r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
                    if (row is not null)
                    {
                        var captures = await db.Set<GroupDrawCapture>()
                            .Where(r => r.WorkspaceId == workspaceId && r.GroupId == groupId).ToListAsync(token);
                        foreach (var capture in captures)
                        {
                            _ = protector.For(GroupScopes.DrawCapture(groupId, capture.ParticipantId))
                                .Read("display-name", capture.DisplayNameCipher);
                        }
                        db.Set<GroupDrawCapture>().RemoveRange(captures);
                        db.Set<GroupDrawRow>().Remove(row);
                    }
                    break;
                }
            case GroupTargets.Division:
                {
                    var groupId = GroupTargets.GroupId(target);
                    var row = await db.Set<GroupDivisionRow>().SingleOrDefaultAsync(r =>
                        r.WorkspaceId == workspaceId && r.GroupId == groupId, token);
                    if (row is not null)
                    {
                        var teams = await db.Set<GroupDivisionTeam>()
                            .Where(r => r.WorkspaceId == workspaceId && r.GroupId == groupId).ToListAsync(token);
                        foreach (var team in teams)
                        {
                            if (team.NameCipher is not null)
                            {
                                _ = protector.For(GroupScopes.DivisionTeam(groupId, team.TeamId))
                                    .Read("name", team.NameCipher);
                            }
                        }
                        var captures = await db.Set<GroupDivisionCapture>()
                            .Where(r => r.WorkspaceId == workspaceId && r.GroupId == groupId).ToListAsync(token);
                        foreach (var capture in captures)
                        {
                            _ = protector.For(GroupScopes.DivisionCapture(groupId, capture.ParticipantId))
                                .Read("display-name", capture.DisplayNameCipher);
                        }
                        db.Set<GroupDivisionCapture>().RemoveRange(captures);
                        db.Set<GroupDivisionTeam>().RemoveRange(teams);
                        db.Set<GroupDivisionRow>().Remove(row);
                    }
                    break;
                }
            case GroupTargets.Arrangement:
                {
                    var arrangementId = GroupTargets.OwnerId(target);
                    var row = await db.Set<GroupArrangementRow>().SingleOrDefaultAsync(r =>
                        r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId, token);
                    if (row is not null)
                    {
                        _ = protector.For(GroupScopes.Arrangement(arrangementId)).Read("name", row.NameCipher);
                        var teams = await db.Set<GroupArrangementTeam>()
                            .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId)
                            .ToListAsync(token);
                        foreach (var team in teams)
                        {
                            if (team.NameCipher is not null)
                            {
                                _ = protector.For(GroupScopes.ArrangementTeam(arrangementId, team.TeamId))
                                    .Read("name", team.NameCipher);
                            }
                        }
                        var captures = await db.Set<GroupArrangementCapture>()
                            .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId)
                            .ToListAsync(token);
                        foreach (var capture in captures)
                        {
                            _ = protector.For(GroupScopes.ArrangementCapture(arrangementId, capture.ParticipantId))
                                .Read("display-name", capture.DisplayNameCipher);
                        }
                        var people = await db.Set<GroupArrangementPerson>()
                            .Where(r => r.WorkspaceId == workspaceId && r.ArrangementId == arrangementId)
                            .ToListAsync(token);
                        foreach (var person in people)
                        {
                            _ = protector.For(GroupScopes.ArrangementPerson(arrangementId, person.ParticipantId))
                                .Read("display-name", person.DisplayNameCipher);
                        }
                        db.Set<GroupArrangementCapture>().RemoveRange(captures);
                        db.Set<GroupArrangementPerson>().RemoveRange(people);
                        db.Set<GroupArrangementTeam>().RemoveRange(teams);
                        db.Set<GroupArrangementRow>().Remove(row);
                    }
                    break;
                }
            case GroupTargets.Quick:
                throw new InvalidEditException();
        }
    }
}
