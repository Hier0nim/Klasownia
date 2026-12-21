using System.Security.Cryptography;
using Klasownia.Api.Auth;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api;

internal sealed partial class KlasowniaDbContext(DbContextOptions<KlasowniaDbContext> options,
    IDataProtectionProvider provider) : DbContext(options)
{
    public DbSet<Workspace> Workspaces => Set<Workspace>();
    public DbSet<DeviceSession> DeviceSessions => Set<DeviceSession>();
    public DbSet<EmailLookupKey> EmailLookupKeys => Set<EmailLookupKey>();
    public DbSet<EmailChallenge> EmailChallenges => Set<EmailChallenge>();
    public DbSet<Pairing> Pairings => Set<Pairing>();

    /// <summary>Only the first write may create the envelope, after advancing the cursor to one.</summary>
    public RowProtector ProtectRows(Workspace workspace, bool firstWrite = false) =>
        new(workspace.Id, workspace.OpenKey(provider, createIfMissing: firstWrite));

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Workspace>().HasIndex(w => w.EmailHash).IsUnique();
        modelBuilder.Entity<Workspace>().HasIndex(w => w.RecoveryKeyHash).IsUnique();
        modelBuilder.Entity<Pairing>().HasOne<DeviceSession>().WithMany().HasForeignKey(p => p.OriginSessionId)
            .OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<Pairing>().HasOne(p => p.ApprovedBy).WithMany().OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<DeviceSession>().HasOne<Workspace>().WithMany().HasForeignKey(d => d.WorkspaceId);
        ConfigureClassroom(modelBuilder);
    }

    partial void ConfigureClassroom(ModelBuilder modelBuilder);

    /// <summary>Check workspace and email key envelopes without loading classroom data.</summary>
    public async Task VerifyKeysAsync()
    {
        if (await Workspaces.AnyAsync(w => w.Cursor > 0 && w.WrappedKey == null))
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
