using System.Security.Cryptography;
using Klasownia.Api.Auth;
using Klasownia.Api.Sync;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api;

internal sealed class KlasowniaDbContext(DbContextOptions<KlasowniaDbContext> options,
    IDataProtectionProvider provider) : DbContext(options)
{
    public DbSet<Workspace> Workspaces => Set<Workspace>();
    public DbSet<WorkspaceDocument> Documents => Set<WorkspaceDocument>();
    public DbSet<MutationReceipt> MutationReceipts => Set<MutationReceipt>();
    public DbSet<DeviceSession> DeviceSessions => Set<DeviceSession>();
    public DbSet<EmailLookupKey> EmailLookupKeys => Set<EmailLookupKey>();
    public DbSet<EmailChallenge> EmailChallenges => Set<EmailChallenge>();
    public DbSet<Pairing> Pairings => Set<Pairing>();

    /// <summary>Open before advancing the cursor. Dispose after the operation, even if it rolls back.</summary>
    public WorkspaceDocuments DocumentsFor(Workspace workspace) => new(Documents, workspace, provider);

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
        modelBuilder.Entity<Pairing>().HasOne(p => p.ApprovedBy).WithMany().OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<WorkspaceDocument>().HasOne<Workspace>().WithMany().HasForeignKey(d => d.WorkspaceId);
        modelBuilder.Entity<MutationReceipt>().HasOne<Workspace>().WithMany().HasForeignKey(r => r.WorkspaceId);
        modelBuilder.Entity<DeviceSession>().HasOne<Workspace>().WithMany().HasForeignKey(d => d.WorkspaceId);
    }

    /// <summary>Check workspace and email key envelopes without loading document contents.</summary>
    public async Task VerifyKeysAsync()
    {
        if (await Documents.AnyAsync(d => !Workspaces.Any(w => w.Id == d.WorkspaceId && w.WrappedKey != null)))
        {
            throw new CryptographicException("Missing workspace key for stored documents.");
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
