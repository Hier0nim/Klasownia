using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Klasownia.Api.Tests;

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
        using var documents = _db.DocumentsFor(_workspace);
        using var others = _db.DocumentsFor(other);
        _workspace.Cursor++;
        other.Cursor++;
        var document = documents.CreateReplacement("lesson:123", "synthetic"u8);
        Assert.Throws<ArgumentException>(() => others.Read(document));
        Assert.Null(other.WrappedKey);
        others.CreateReplacement("lesson:123", "another"u8);

        _workspace.WrappedKey!.CopyTo(other.WrappedKey!, 0);
        using var swapped = _db.DocumentsFor(other);
        other.Cursor++;
        Assert.ThrowsAny<CryptographicException>(() => swapped.CreateReplacement("timer", "synthetic"u8));
        Assert.Equal(_workspace.WrappedKey, other.WrappedKey);
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    public void BlankDocumentKeyIsRejectedBeforeEncryption(string key)
    {
        using var documents = _db.DocumentsFor(_workspace);
        _workspace.Cursor++;
        Assert.Throws<ArgumentException>(() => documents.CreateReplacement(key, "synthetic"u8));
        Assert.Throws<ArgumentException>(() => documents.CreateTombstone(key, DateTime.UtcNow));
        Assert.Null(_workspace.WrappedKey);
    }

    [Theory]
    [InlineData(-1, 0)]
    [InlineData(-2, -1)]
    [InlineData(5, 5)]
    [InlineData(5, 7)]
    public void FactoriesRequireOneAdvanceToAPositiveCommitCursor(long openingCursor, long cursor)
    {
        _workspace.Cursor = openingCursor;
        using var documents = _db.DocumentsFor(_workspace);
        _workspace.Cursor = cursor;
        Assert.Throws<InvalidOperationException>(() => documents.CreateReplacement("timer", "synthetic"u8));
        Assert.Throws<InvalidOperationException>(() => documents.CreateTombstone("timer", DateTime.UtcNow));
        Assert.Equal(cursor, _workspace.Cursor);
        Assert.Null(_workspace.WrappedKey);
    }

    [Fact]
    public void TombstonesNeverOpenAKeyOrCarryAPayload()
    {
        using var documents = _db.DocumentsFor(_workspace);
        _workspace.Cursor++;
        var row = documents.CreateTombstone("timer", DateTime.UtcNow);
        Assert.Equal(1, row.Revision);
        Assert.Empty(row.Ciphertext);
        Assert.Empty(row.Nonce);
        Assert.Empty(row.Tag);
        Assert.Throws<ArgumentException>(() => documents.Read(row));
        Assert.Null(_workspace.WrappedKey);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    public void MissingEnvelopeCannotBeRecreatedAfterARead(long cursor)
    {
        _workspace.Cursor = cursor;
        using var documents = _db.DocumentsFor(_workspace);
        var original = new Workspace(_workspace.Id);
        using var source = _db.DocumentsFor(original);
        original.Cursor++;
        var row = source.CreateReplacement("timer", "synthetic"u8);
        Assert.ThrowsAny<CryptographicException>(() => documents.Read(row));
        _workspace.Cursor++;
        Assert.ThrowsAny<CryptographicException>(() => documents.CreateReplacement("timer", "synthetic"u8));
        Assert.Null(_workspace.WrappedKey);
    }

    [Fact]
    public void LaterCommitCannotReplaceAMissingKeyEvenWithoutReading()
    {
        _workspace.Cursor = 1;
        using var documents = _db.DocumentsFor(_workspace);
        _workspace.Cursor++;
        Assert.ThrowsAny<CryptographicException>(() => documents.CreateReplacement("timer", "synthetic"u8));
        Assert.Null(_workspace.WrappedKey);
    }

    [Fact]
    public void ReplacementsShareARevisionButNotANonceAcrossTrackerClears()
    {
        using var documents = _db.DocumentsFor(_workspace);
        _workspace.Cursor++;
        var first = documents.CreateReplacement("timer", "synthetic"u8);
        _db.Documents.Add(first);
        _db.ChangeTracker.Clear();
        var second = documents.CreateReplacement("timer", "synthetic"u8);
        Assert.Equal(1, _workspace.Cursor);
        Assert.Equal(1, first.Revision);
        Assert.Equal(1, second.Revision);
        Assert.NotEqual(first.Nonce, second.Nonce);
        Assert.Equal("synthetic"u8.ToArray(), documents.Read(first));
        Assert.Equal("synthetic"u8.ToArray(), documents.Read(second));
        Assert.Empty(_db.ChangeTracker.Entries());
    }

    [Fact]
    public void DisposedOperationCannotReopenAKeyOrCreateRows()
    {
        var documents = _db.DocumentsFor(_workspace);
        WorkspaceDocument row;
        using (documents)
        {
            _workspace.Cursor++;
            row = documents.CreateReplacement("timer", "synthetic"u8);
        }
        Assert.Throws<ObjectDisposedException>(() => documents.Rows);
        Assert.Throws<ObjectDisposedException>(() => documents.Read(row));
        Assert.Throws<ObjectDisposedException>(() => documents.CreateReplacement("timer", "synthetic"u8));
        Assert.Throws<ObjectDisposedException>(() => documents.CreateTombstone("timer", DateTime.UtcNow));
    }

    [Theory]
    [InlineData("conflict:123")]
    [InlineData("lesson:456")]
    [InlineData("lesson:123:456")]
    public void MovingCiphertextToAnotherKeyFailsAuthentication(string key)
    {
        using var documents = _db.DocumentsFor(_workspace);
        _workspace.Cursor++;
        var first = documents.CreateReplacement("lesson:123", "synthetic"u8);
        var second = documents.CreateReplacement(key, "synthetic"u8);
        Assert.NotEqual(first.Nonce, second.Nonce);
        first.Nonce.CopyTo(second.Nonce, 0);
        first.Tag.CopyTo(second.Tag, 0);
        first.Ciphertext.CopyTo(second.Ciphertext, 0);
        Assert.ThrowsAny<CryptographicException>(() => documents.Read(second));
    }
}
