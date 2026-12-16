using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Klasownia.Api.Tests.Persistence;

public sealed class WorkspaceProtectionTests : IDisposable
{
    private readonly KlasowniaDbContext _db = new(
        new DbContextOptionsBuilder<KlasowniaDbContext>().UseSqlite("Data Source=:memory:").Options,
        new EphemeralDataProtectionProvider());
    private readonly Workspace _workspace = new(Guid.NewGuid());

    public void Dispose() => _db.Dispose();

    [Fact]
    public void EmptyWorkspaceIdIsRejectedBeforeEncryption()
    {
        Assert.Throws<ArgumentException>(() => new Workspace(Guid.Empty));
    }

    [Fact]
    public void WorkspaceKeysCannotBeSwappedOrSilentlyReplaced()
    {
        var other = new Workspace(Guid.NewGuid());
        _workspace.Cursor++;
        other.Cursor++;
        using var first = _db.ProtectRows(_workspace, firstWrite: true);
        using var second = _db.ProtectRows(other, firstWrite: true);
        _workspace.WrappedKey!.CopyTo(other.WrappedKey!, 0);
        Assert.ThrowsAny<CryptographicException>(() => _db.ProtectRows(other, firstWrite: true));
        Assert.Equal(_workspace.WrappedKey, other.WrappedKey);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(2)]
    public void OnlyTheFirstCommitCanCreateAKey(long cursor)
    {
        _workspace.Cursor = cursor;
        Assert.Throws<CryptographicException>(() => _db.ProtectRows(_workspace, firstWrite: true));
        Assert.Null(_workspace.WrappedKey);
    }
}
