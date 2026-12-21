using System.Security.Cryptography;
using System.Text.Json;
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
    public void NewWorkspaceStartsWithEmptyGuidGeneration()
    {
        Assert.Equal(Guid.Empty, _workspace.Generation);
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

    [Fact]
    public void CellsAreBoundToWorkspaceAndUseWebJsonOptions()
    {
        var other = new Workspace(Guid.NewGuid());
        _workspace.Cursor++;
        other.Cursor++;
        using var protector = _db.ProtectRows(_workspace, firstWrite: true);
        using var otherProtector = _db.ProtectRows(other, firstWrite: true);
        var cells = protector.For("class:row");
        var sealedValue = cells.Seal("metadata", new { DisplayName = "Synthetic", Count = 2 });
        Assert.DoesNotContain("Synthetic", System.Text.Encoding.UTF8.GetString(sealedValue));
        var value = cells.Open<JsonElement>("metadata", sealedValue);
        Assert.Equal("Synthetic", value.GetProperty("displayName").GetString());
        Assert.Equal(2, value.GetProperty("count").GetInt32());
        Assert.ThrowsAny<CryptographicException>(() => cells.Read("name", sealedValue));
        Assert.ThrowsAny<CryptographicException>(() => protector.For("class:other").Read("metadata", sealedValue));
        Assert.ThrowsAny<CryptographicException>(() =>
            otherProtector.For("class:row").Open<JsonElement>("metadata", sealedValue));
    }
}
