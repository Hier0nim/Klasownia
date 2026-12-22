using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Klasownia.Api.Classroom;

internal interface ICabinetChildRow
{
    public Guid WorkspaceId { get; }
    public string CabinetId { get; }
}

/// <summary>One saved Ocenomat set. Children are keyed by the wire IDs or row IDs used for encryption.</summary>
[PrimaryKey(nameof(WorkspaceId), nameof(CabinetId))]
internal sealed class CabinetRecordRow
{
    public Guid WorkspaceId { get; set; }
    public string CabinetId { get; set; } = "";
    public byte[] NameCipher { get; set; } = [];
    public int Color { get; set; }
    public bool? Demo { get; set; }
}

[PrimaryKey(nameof(WorkspaceId), nameof(CabinetId), nameof(TaskId))]
internal sealed class CabinetTaskRow : ICabinetChildRow
{
    public Guid WorkspaceId { get; set; }
    public string CabinetId { get; set; } = "";
    public string TaskId { get; set; } = "";
    public int Position { get; set; }
    public byte[] TitleCipher { get; set; } = [];
    public byte[] UrlCipher { get; set; } = [];
}

[PrimaryKey(nameof(WorkspaceId), nameof(CabinetId))]
internal sealed class CabinetRoundRow : ICabinetChildRow
{
    public Guid WorkspaceId { get; set; }
    public string CabinetId { get; set; } = "";
    public long Number { get; set; }
}

[PrimaryKey(nameof(WorkspaceId), nameof(CabinetId), nameof(BoxId))]
internal sealed class CabinetBoxRow : ICabinetChildRow
{
    public Guid WorkspaceId { get; set; }
    public string CabinetId { get; set; } = "";
    public string BoxId { get; set; } = "";
    public string TaskId { get; set; } = "";
    public int Position { get; set; }
    public bool Opened { get; set; }
}

/// <summary>The optional locker-turn state attached to the current round of a cabinet.</summary>
[PrimaryKey(nameof(WorkspaceId), nameof(CabinetId))]
internal sealed class CabinetSessionRow : ICabinetChildRow
{
    public Guid WorkspaceId { get; set; }
    public string CabinetId { get; set; } = "";
    public string RoundId { get; set; } = "";
    public string Mode { get; set; } = "";
    public byte[] RosterKeyCipher { get; set; } = [];
    public byte[]? RosterLabelCipher { get; set; }
    public byte[] CurrentCipher { get; set; } = [];
    public bool HasRoster { get; set; }
    public bool HasGuests { get; set; }
    public byte[]? ExtrasCipher { get; set; }
}

/// <summary>Ordered drawn, queue or served IDs of one locker session.</summary>
[PrimaryKey(nameof(WorkspaceId), nameof(CabinetId), nameof(RowId))]
internal sealed class CabinetSessionEntryRow : ICabinetChildRow
{
    public Guid WorkspaceId { get; set; }
    public string CabinetId { get; set; } = "";
    public Guid RowId { get; set; }
    public int Kind { get; set; }
    public int Position { get; set; }
    public byte[] ValueCipher { get; set; } = [];
}

/// <summary>Ordered student rows for the students, roster or guests list of a locker session.</summary>
[PrimaryKey(nameof(WorkspaceId), nameof(CabinetId), nameof(RowId))]
internal sealed class CabinetSessionStudentRow : ICabinetChildRow
{
    public Guid WorkspaceId { get; set; }
    public string CabinetId { get; set; } = "";
    public Guid RowId { get; set; }
    public int ListKind { get; set; }
    public int Position { get; set; }
    public byte[] IdCipher { get; set; } = [];
    public byte[] NameCipher { get; set; } = [];
    public long? Label { get; set; }
    public bool? Temporary { get; set; }
    public bool? Absent { get; set; }
    public byte[]? ExtrasCipher { get; set; }
}

/// <summary>The single workspace timer slot. Status-specific fields are null for other statuses.</summary>
[PrimaryKey(nameof(WorkspaceId))]
internal sealed class CabinetTimerRow
{
    public Guid WorkspaceId { get; set; }
    public string Status { get; set; } = "";
    public string Mode { get; set; } = "";
    public long WorkMs { get; set; }
    public long RestMs { get; set; }
    public long Count { get; set; }
    public bool Sound { get; set; }
    public string? Phase { get; set; }
    public long? Round { get; set; }
    public long? DeadlineMs { get; set; }
    public long? RemainingMs { get; set; }
}

internal static class CabinetsModel
{
    internal static void Configure(ModelBuilder modelBuilder)
    {
        ConfigureCabinet(modelBuilder.Entity<CabinetRecordRow>());
        ConfigureTask(modelBuilder.Entity<CabinetTaskRow>());
        ConfigureRound(modelBuilder.Entity<CabinetRoundRow>());
        ConfigureBox(modelBuilder.Entity<CabinetBoxRow>());
        ConfigureSession(modelBuilder.Entity<CabinetSessionRow>());
        ConfigureEntry(modelBuilder.Entity<CabinetSessionEntryRow>());
        ConfigureStudent(modelBuilder.Entity<CabinetSessionStudentRow>());
        modelBuilder.Entity<CabinetTimerRow>(table =>
        {
            table.ToTable("ClassroomTimers");
            table.HasKey(row => row.WorkspaceId);
            table.Property(row => row.Status).HasMaxLength(16).IsRequired();
            table.Property(row => row.Mode).HasMaxLength(16).IsRequired();
            table.HasOne<Workspace>().WithMany().HasForeignKey(row => row.WorkspaceId)
                .OnDelete(DeleteBehavior.Cascade);
        });
    }

    private static void ConfigureCabinet(EntityTypeBuilder<CabinetRecordRow> table)
    {
        table.ToTable("ClassroomCabinets");
        table.HasKey(row => new { row.WorkspaceId, row.CabinetId });
        table.Property(row => row.CabinetId).HasMaxLength(128).IsRequired();
        table.Property(row => row.NameCipher).IsRequired();
        table.HasOne<Workspace>().WithMany().HasForeignKey(row => row.WorkspaceId)
            .OnDelete(DeleteBehavior.Cascade);
    }

    private static void ConfigureTask(EntityTypeBuilder<CabinetTaskRow> table)
    {
        table.ToTable("ClassroomCabinetTasks");
        table.HasKey(row => new { row.WorkspaceId, row.CabinetId, row.TaskId });
        table.Property(row => row.CabinetId).HasMaxLength(128).IsRequired();
        table.Property(row => row.TaskId).HasMaxLength(128).IsRequired();
        table.Property(row => row.TitleCipher).IsRequired();
        table.Property(row => row.UrlCipher).IsRequired();
        table.HasOne<CabinetRecordRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.CabinetId }).OnDelete(DeleteBehavior.Cascade);
        table.HasIndex(row => new { row.WorkspaceId, row.CabinetId, row.Position }).IsUnique();
    }

    private static void ConfigureRound(EntityTypeBuilder<CabinetRoundRow> table)
    {
        table.ToTable("ClassroomCabinetRounds");
        table.HasKey(row => new { row.WorkspaceId, row.CabinetId });
        table.Property(row => row.CabinetId).HasMaxLength(128).IsRequired();
        table.HasOne<CabinetRecordRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.CabinetId }).OnDelete(DeleteBehavior.Cascade);
    }

    private static void ConfigureBox(EntityTypeBuilder<CabinetBoxRow> table)
    {
        table.ToTable("ClassroomCabinetBoxes");
        table.HasKey(row => new { row.WorkspaceId, row.CabinetId, row.BoxId });
        table.Property(row => row.CabinetId).HasMaxLength(128).IsRequired();
        table.Property(row => row.BoxId).HasMaxLength(128).IsRequired();
        table.Property(row => row.TaskId).HasMaxLength(128).IsRequired();
        table.HasOne<CabinetRecordRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.CabinetId }).OnDelete(DeleteBehavior.Cascade);
        table.HasOne<CabinetRoundRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.CabinetId }).OnDelete(DeleteBehavior.Cascade);
        table.HasOne<CabinetTaskRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.CabinetId, row.TaskId })
            .OnDelete(DeleteBehavior.Cascade);
        table.HasIndex(row => new { row.WorkspaceId, row.CabinetId, row.TaskId }).IsUnique();
        table.HasIndex(row => new { row.WorkspaceId, row.CabinetId, row.Position }).IsUnique();
    }

    private static void ConfigureSession(EntityTypeBuilder<CabinetSessionRow> table)
    {
        table.ToTable("ClassroomCabinetSessions");
        table.HasKey(row => new { row.WorkspaceId, row.CabinetId });
        table.Property(row => row.CabinetId).HasMaxLength(128).IsRequired();
        table.Property(row => row.RoundId).HasMaxLength(128).IsRequired();
        table.Property(row => row.Mode).HasMaxLength(16).IsRequired();
        table.Property(row => row.RosterKeyCipher).IsRequired();
        table.Property(row => row.CurrentCipher).IsRequired();
        table.HasOne<CabinetRecordRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.CabinetId }).OnDelete(DeleteBehavior.Cascade);
        table.HasOne<CabinetBoxRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.CabinetId, row.RoundId })
            .OnDelete(DeleteBehavior.Cascade);
    }

    private static void ConfigureEntry(EntityTypeBuilder<CabinetSessionEntryRow> table)
    {
        table.ToTable("ClassroomCabinetSessionEntries");
        table.HasKey(row => new { row.WorkspaceId, row.CabinetId, row.RowId });
        table.Property(row => row.CabinetId).HasMaxLength(128).IsRequired();
        table.Property(row => row.ValueCipher).IsRequired();
        table.HasOne<CabinetSessionRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.CabinetId }).OnDelete(DeleteBehavior.Cascade);
        table.HasIndex(row => new { row.WorkspaceId, row.CabinetId, row.Kind, row.Position }).IsUnique();
    }

    private static void ConfigureStudent(EntityTypeBuilder<CabinetSessionStudentRow> table)
    {
        table.ToTable("ClassroomCabinetSessionStudents");
        table.HasKey(row => new { row.WorkspaceId, row.CabinetId, row.RowId });
        table.Property(row => row.CabinetId).HasMaxLength(128).IsRequired();
        table.Property(row => row.IdCipher).IsRequired();
        table.Property(row => row.NameCipher).IsRequired();
        table.HasOne<CabinetSessionRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.CabinetId }).OnDelete(DeleteBehavior.Cascade);
        table.HasIndex(row => new { row.WorkspaceId, row.CabinetId, row.ListKind, row.Position }).IsUnique();
    }
}
