using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

internal sealed class GroupScopeRow
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public string Scope { get; set; } = "";
    public string? Tool { get; set; }
}

internal sealed class GroupLifecycleRow
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public string State { get; set; } = "";
}

internal sealed class GroupNameRow
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public byte[]? NameCipher { get; set; }
}

internal sealed class GroupMembershipRow
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
}

internal sealed class GroupMembershipEntry
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
}

internal sealed class GroupOrderRow
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
}

internal sealed class GroupOrderEntry
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
}

internal sealed class GroupSessionRow
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
}

internal sealed class GroupSessionAbsent
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
}

internal sealed class GroupSessionGuest
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
}

internal sealed class GroupProfileRow
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid ParticipantId { get; set; }
    public byte[] DisplayNameCipher { get; set; } = [];
    public long Label { get; set; }
    public bool Guest { get; set; }
}

internal sealed class GroupQuickRow
{
    public Guid WorkspaceId { get; set; }
    public string Tool { get; set; } = "";
    public Guid? GroupId { get; set; }
}

internal sealed class GroupDrawRow
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public string Status { get; set; } = "";
    public Guid? WinnerId { get; set; }
    public int? NoRepeat { get; set; }
    public string? Mode { get; set; }
    public bool ServedPresent { get; set; }
    public bool DrawnIdsPresent { get; set; }
    public bool CapturedPresent { get; set; }
}

internal sealed class GroupDrawQueue
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
}

internal sealed class GroupDrawServed
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
}

internal sealed class GroupDrawDrawn
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
}

internal sealed class GroupDrawCapture
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
    public byte[] DisplayNameCipher { get; set; } = [];
    public long Label { get; set; }
}

internal sealed class GroupDivisionRow
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public string Status { get; set; } = "";
    public string? Mode { get; set; }
    public int? Count { get; set; }
    public int? Size { get; set; }
    public int? Value { get; set; }
    public bool CapturedPresent { get; set; }
}

internal sealed class GroupDivisionTeam
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid TeamId { get; set; }
    public int Position { get; set; }
    public byte[]? NameCipher { get; set; }
    public bool NamePresent { get; set; }
    public int? Color { get; set; }
}

internal sealed class GroupDivisionTeamMember
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid TeamId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
}

internal sealed class GroupDivisionPin
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
}

internal sealed class GroupDivisionCapture
{
    public Guid WorkspaceId { get; set; }
    public Guid GroupId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
    public byte[] DisplayNameCipher { get; set; } = [];
    public long Label { get; set; }
    public bool? Guest { get; set; }
}

internal sealed class GroupArrangementRow
{
    public Guid WorkspaceId { get; set; }
    public Guid ArrangementId { get; set; }
    public Guid SourceGroupId { get; set; }
    public byte[] NameCipher { get; set; } = [];
    public string Mode { get; set; } = "";
    public int Value { get; set; }
    public int? Count { get; set; }
    public int? Size { get; set; }
    public bool CapturedPresent { get; set; }
}

internal sealed class GroupArrangementTeam
{
    public Guid WorkspaceId { get; set; }
    public Guid ArrangementId { get; set; }
    public Guid TeamId { get; set; }
    public int Position { get; set; }
    public byte[]? NameCipher { get; set; }
    public bool NamePresent { get; set; }
    public int? Color { get; set; }
}

internal sealed class GroupArrangementTeamMember
{
    public Guid WorkspaceId { get; set; }
    public Guid ArrangementId { get; set; }
    public Guid TeamId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
}

internal sealed class GroupArrangementPin
{
    public Guid WorkspaceId { get; set; }
    public Guid ArrangementId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
}

internal sealed class GroupArrangementCapture
{
    public Guid WorkspaceId { get; set; }
    public Guid ArrangementId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
    public byte[] DisplayNameCipher { get; set; } = [];
    public long Label { get; set; }
    public bool? Guest { get; set; }
}

internal sealed class GroupArrangementPerson
{
    public Guid WorkspaceId { get; set; }
    public Guid ArrangementId { get; set; }
    public Guid ParticipantId { get; set; }
    public int Position { get; set; }
    public byte[] DisplayNameCipher { get; set; } = [];
    public long Label { get; set; }
    public bool Guest { get; set; }
}

internal static class GroupModel
{
    internal static void Configure(ModelBuilder modelBuilder)
    {
        var scope = modelBuilder.Entity<GroupScopeRow>().ToTable("GroupScopes");
        scope.HasKey(r => new { r.WorkspaceId, r.GroupId });
        scope.HasOne<Workspace>().WithMany().HasForeignKey(r => r.WorkspaceId).OnDelete(DeleteBehavior.Cascade);

        RootGroup<GroupLifecycleRow>(modelBuilder, "GroupLifecycles")
            .Property(r => r.State);
        RootGroup<GroupNameRow>(modelBuilder, "GroupNames");
        RootGroup<GroupMembershipRow>(modelBuilder, "GroupMemberships");
        RootGroup<GroupOrderRow>(modelBuilder, "GroupOrders");
        RootGroup<GroupSessionRow>(modelBuilder, "GroupSessions");
        RootGroup<GroupDrawRow>(modelBuilder, "GroupDraws");
        RootGroup<GroupDivisionRow>(modelBuilder, "GroupDivisions");

        var profile = modelBuilder.Entity<GroupProfileRow>().ToTable("GroupProfiles");
        profile.HasKey(r => new { r.WorkspaceId, r.GroupId, r.ParticipantId });
        profile.HasOne<GroupScopeRow>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.GroupId }).OnDelete(DeleteBehavior.Cascade);
        profile.HasIndex(r => new { r.WorkspaceId, r.GroupId, r.Label }).IsUnique();

        var quick = modelBuilder.Entity<GroupQuickRow>().ToTable("GroupQuicks");
        quick.HasKey(r => new { r.WorkspaceId, r.Tool });
        quick.HasOne<Workspace>().WithMany().HasForeignKey(r => r.WorkspaceId).OnDelete(DeleteBehavior.Cascade);
        quick.HasOne<GroupScopeRow>().WithMany().HasForeignKey(r => new { r.WorkspaceId, r.GroupId })
            .OnDelete(DeleteBehavior.NoAction);
        quick.HasIndex(r => new { r.WorkspaceId, r.GroupId }).IsUnique().HasFilter("\"GroupId\" IS NOT NULL");

        Entry<GroupMembershipRow, GroupMembershipEntry>(
            modelBuilder, "GroupMembershipEntries", e => new { e.WorkspaceId, e.GroupId, e.ParticipantId });
        Entry<GroupOrderRow, GroupOrderEntry>(
            modelBuilder, "GroupOrderEntries", e => new { e.WorkspaceId, e.GroupId, e.ParticipantId });
        Entry<GroupSessionRow, GroupSessionAbsent>(
            modelBuilder, "GroupSessionAbsents", e => new { e.WorkspaceId, e.GroupId, e.ParticipantId });
        Entry<GroupSessionRow, GroupSessionGuest>(
            modelBuilder, "GroupSessionGuests", e => new { e.WorkspaceId, e.GroupId, e.ParticipantId });

        Entry<GroupDrawRow, GroupDrawQueue>(
            modelBuilder, "GroupDrawQueues", e => new { e.WorkspaceId, e.GroupId, e.ParticipantId });
        Entry<GroupDrawRow, GroupDrawServed>(
            modelBuilder, "GroupDrawServed", e => new { e.WorkspaceId, e.GroupId, e.ParticipantId });
        Entry<GroupDrawRow, GroupDrawDrawn>(
            modelBuilder, "GroupDrawDrawn", e => new { e.WorkspaceId, e.GroupId, e.ParticipantId });
        Entry<GroupDrawRow, GroupDrawCapture>(
            modelBuilder, "GroupDrawCaptures", e => new { e.WorkspaceId, e.GroupId, e.ParticipantId });

        Entry<GroupDivisionRow, GroupDivisionTeam>(
            modelBuilder, "GroupDivisionTeams", e => new { e.WorkspaceId, e.GroupId, e.TeamId });
        Entry<GroupDivisionTeam, GroupDivisionTeamMember>(
            modelBuilder, "GroupDivisionTeamMembers",
            e => new { e.WorkspaceId, e.GroupId, e.TeamId, e.ParticipantId });
        Entry<GroupDivisionRow, GroupDivisionPin>(
            modelBuilder, "GroupDivisionPins", e => new { e.WorkspaceId, e.GroupId, e.ParticipantId });
        Entry<GroupDivisionRow, GroupDivisionCapture>(
            modelBuilder, "GroupDivisionCaptures", e => new { e.WorkspaceId, e.GroupId, e.ParticipantId });

        var arrangement = modelBuilder.Entity<GroupArrangementRow>().ToTable("GroupArrangements");
        arrangement.HasKey(r => new { r.WorkspaceId, r.ArrangementId });
        arrangement.HasOne<Workspace>().WithMany().HasForeignKey(r => r.WorkspaceId).OnDelete(DeleteBehavior.Cascade);

        Entry<GroupArrangementRow, GroupArrangementTeam>(
            modelBuilder, "GroupArrangementTeams", e => new { e.WorkspaceId, e.ArrangementId, e.TeamId });
        Entry<GroupArrangementTeam, GroupArrangementTeamMember>(
            modelBuilder, "GroupArrangementTeamMembers",
            e => new { e.WorkspaceId, e.ArrangementId, e.TeamId, e.ParticipantId });
        Entry<GroupArrangementRow, GroupArrangementPin>(
            modelBuilder, "GroupArrangementPins", e => new { e.WorkspaceId, e.ArrangementId, e.ParticipantId });
        Entry<GroupArrangementRow, GroupArrangementCapture>(
            modelBuilder, "GroupArrangementCaptures", e => new { e.WorkspaceId, e.ArrangementId, e.ParticipantId });
        Entry<GroupArrangementRow, GroupArrangementPerson>(
            modelBuilder, "GroupArrangementPeople", e => new { e.WorkspaceId, e.ArrangementId, e.ParticipantId });
    }

    private static Microsoft.EntityFrameworkCore.Metadata.Builders.EntityTypeBuilder<T> RootGroup<T>(
        ModelBuilder modelBuilder, string tableName) where T : class
    {
        var entity = modelBuilder.Entity<T>().ToTable(tableName);
        entity.HasKey("WorkspaceId", "GroupId");
        entity.HasOne<GroupScopeRow>().WithMany()
            .HasForeignKey("WorkspaceId", "GroupId").OnDelete(DeleteBehavior.Cascade);
        return entity;
    }

    private static void Entry<TPrincipal, TEntry>(
        ModelBuilder modelBuilder, string tableName, System.Linq.Expressions.Expression<Func<TEntry, object?>> key)
        where TEntry : class where TPrincipal : class
    {
        var entity = modelBuilder.Entity<TEntry>().ToTable(tableName);
        entity.HasKey(key);
        var owner = modelBuilder.Entity<TPrincipal>().Metadata.FindPrimaryKey()!;
        entity.HasOne<TPrincipal>().WithMany().HasForeignKey(owner.Properties.Select(p => p.Name).ToArray())
            .OnDelete(DeleteBehavior.Cascade);
    }
}
