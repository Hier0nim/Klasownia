using System.Security.Cryptography;
using Klasownia.Api.Auth;
using Klasownia.Api.Classes;
using Klasownia.Api.Sync;
using Klasownia.Api.Teaching;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api;

internal sealed class KlasowniaDbContext(DbContextOptions<KlasowniaDbContext> options,
    IDataProtectionProvider provider) : DbContext(options)
{
    public DbSet<Workspace> Workspaces => Set<Workspace>();
    public DbSet<TeachingClass> Classes => Set<TeachingClass>();
    public DbSet<ClassPupil> ClassPupils => Set<ClassPupil>();
    public DbSet<TeachingLayout> TeachingLayouts => Set<TeachingLayout>();
    public DbSet<Lesson> Lessons => Set<Lesson>();
    public DbSet<ToolSelection> ToolSelections => Set<ToolSelection>();
    public DbSet<LessonParticipant> LessonParticipants => Set<LessonParticipant>();
    public DbSet<DrawState> DrawStates => Set<DrawState>();
    public DbSet<Division> Divisions => Set<Division>();
    public DbSet<Team> Teams => Set<Team>();
    public DbSet<TeamMember> TeamMembers => Set<TeamMember>();
    public DbSet<TeamPin> TeamPins => Set<TeamPin>();
    public DbSet<Schedule> Schedules => Set<Schedule>();
    public DbSet<GameMatch> GameMatches => Set<GameMatch>();
    public DbSet<CourtChoice> CourtChoices => Set<CourtChoice>();
    public DbSet<TaskSet> TaskSets => Set<TaskSet>();
    public DbSet<CabinetTask> CabinetTasks => Set<CabinetTask>();
    public DbSet<CabinetRound> CabinetRounds => Set<CabinetRound>();
    public DbSet<CabinetBox> CabinetBoxes => Set<CabinetBox>();
    public DbSet<TurnSession> TurnSessions => Set<TurnSession>();
    public DbSet<TurnParticipant> TurnParticipants => Set<TurnParticipant>();
    public DbSet<LessonTimer> LessonTimers => Set<LessonTimer>();
    public DbSet<MutationReceipt> MutationReceipts => Set<MutationReceipt>();
    public DbSet<DeviceSession> DeviceSessions => Set<DeviceSession>();
    public DbSet<EmailLookupKey> EmailLookupKeys => Set<EmailLookupKey>();
    public DbSet<EmailChallenge> EmailChallenges => Set<EmailChallenge>();
    public DbSet<Pairing> Pairings => Set<Pairing>();

    /// <summary>Only the first write may create the envelope, after advancing the cursor to one.</summary>
    public RowProtector ProtectRows(Workspace workspace, bool firstWrite = false) =>
        new(workspace.Id, workspace.OpenKey(provider, createIfMissing: firstWrite));

    /// <summary>Return the original cursor and whether the request matches, or null for a new ID.</summary>
    public async Task<(long Cursor, bool Matches)?> CheckReceiptAsync(Guid workspaceId, Guid mutationId,
        byte[] hash, CancellationToken cancellationToken)
    {
        var receipt = await MutationReceipts.SingleOrDefaultAsync(r => r.WorkspaceId == workspaceId &&
            r.MutationId == mutationId, cancellationToken);
        if (receipt is null)
        {
            return null;
        }
        var original = ReceiptProtector(workspaceId, mutationId).Unprotect(receipt.ProtectedHash);
        return (receipt.Cursor, CryptographicOperations.FixedTimeEquals(original, hash));
    }

    /// <summary>Track the receipt for the current commit without saving it.</summary>
    public void AddReceipt(Workspace workspace, Guid mutationId, byte[] hash, DateTime committedUtc)
    {
        MutationReceipts.Add(new MutationReceipt
        {
            WorkspaceId = workspace.Id,
            MutationId = mutationId,
            Cursor = workspace.Cursor,
            CommittedUtc = committedUtc,
            ProtectedHash = ReceiptProtector(workspace.Id, mutationId).Protect(hash),
        });
    }

    private IDataProtector ReceiptProtector(Guid workspaceId, Guid mutationId) =>
        provider.CreateProtector("MutationReceipt.v1", workspaceId.ToString("D"), mutationId.ToString("D"));

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Workspace>().HasIndex(w => w.EmailHash).IsUnique();
        modelBuilder.Entity<Workspace>().HasIndex(w => w.RecoveryKeyHash).IsUnique();
        modelBuilder.Entity<Pairing>().HasOne<DeviceSession>().WithMany().HasForeignKey(p => p.OriginSessionId)
            .OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<Pairing>().HasOne(p => p.ApprovedBy).WithMany().OnDelete(DeleteBehavior.Cascade);
        TeachingModel.Configure(modelBuilder);
        modelBuilder.Entity<MutationReceipt>().HasOne<Workspace>().WithMany().HasForeignKey(r => r.WorkspaceId);
        modelBuilder.Entity<DeviceSession>().HasOne<Workspace>().WithMany().HasForeignKey(d => d.WorkspaceId);
    }

    /// <summary>Check workspace and email key envelopes without loading teaching data.</summary>
    public async Task VerifyKeysAsync()
    {
        var keyed = Workspaces.Where(w => w.WrappedKey != null).Select(w => w.Id);
        if (await Workspaces.AnyAsync(w => w.Cursor > 0 && w.WrappedKey == null) ||
            await TeachingLayouts.AnyAsync(l => !keyed.Contains(l.WorkspaceId)) ||
            await Lessons.AnyAsync(l => !keyed.Contains(l.WorkspaceId)) ||
            await LessonTimers.AnyAsync(t => !keyed.Contains(t.WorkspaceId)) ||
            await TaskSets.AnyAsync(t => !keyed.Contains(t.WorkspaceId)) ||
            await Classes.AnyAsync(c => !keyed.Contains(c.WorkspaceId)) ||
            await ClassPupils.AnyAsync(p => !keyed.Contains(p.WorkspaceId)))
        {
            throw new CryptographicException("Missing workspace key for stored data.");
        }

        await foreach (var workspace in Workspaces.AsNoTracking().Where(w => w.WrappedKey != null).AsAsyncEnumerable())
        {
            using var key = workspace.OpenKey(provider);
        }

        await using var transaction = await Database.BeginTransactionAsync();
        var lookup = await EmailLookupKeys.SingleOrDefaultAsync();
        if (lookup is null)
        {
            if (await Workspaces.AnyAsync(w => w.EmailHash != null) || await EmailChallenges.AnyAsync())
            {
                throw new CryptographicException("Missing email lookup key.");
            }
            lookup = EmailLookupKey.Create(provider);
            EmailLookupKeys.Add(lookup);
            await SaveChangesAsync();
        }
        using var emailKey = lookup.Open(provider);
        await transaction.CommitAsync();
    }
}
