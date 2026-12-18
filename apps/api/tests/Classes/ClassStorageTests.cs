using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using Klasownia.Api.Classes;
using Klasownia.Api.Sync;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Klasownia.Api.Tests.Classes;

public sealed class ClassStorageTests : IAsyncLifetime
{
    private const string ClassName = "  Synthetic class 4f91\0\ud800";
    private const string PupilName = "Żółć e\u0301 pupil e9dd\udfff";
    private const string ClassSource = "private-class-id-05ad";
    private const string PupilSource = "  shared pupil id 0a8e ";
    private const string ClassMetadata = """{"extra":{"classNote":"private extension 1ffb"}}""";
    private const string PupilMetadata = """{"absent":false,"temporary":true,"extensions":{"unknown":["extra 25cc",null]}}""";
    private readonly DirectoryInfo _directory = Directory.CreateTempSubdirectory();
    private readonly EphemeralDataProtectionProvider _provider = new();
    private readonly ConcurrentQueue<string> _logs = new();
    private readonly Clock _clock = new();
    private readonly Guid _workspace = Guid.NewGuid();
    private readonly Guid _class = Guid.NewGuid();
    private readonly Guid _first = Guid.NewGuid();
    private readonly Guid _second = Guid.NewGuid();
    private string PathName => Path.Combine(_directory.FullName, "test.db");
    private static CancellationToken Token => TestContext.Current.CancellationToken;

    private KlasowniaDbContext Open() => new(new DbContextOptionsBuilder<KlasowniaDbContext>()
        .UseSqlite(new SqliteConnectionStringBuilder { DataSource = PathName, Pooling = false }.ToString())
        .LogTo(_logs.Enqueue).Options, _provider);

    public async ValueTask InitializeAsync()
    {
        await using var db = Open();
        await db.Database.MigrateAsync(Token);
        db.Workspaces.Add(new Workspace(_workspace));
        await db.SaveChangesAsync(Token);
    }

    public ValueTask DisposeAsync()
    {
        _directory.Delete(recursive: true);
        return ValueTask.CompletedTask;
    }

    private async Task StoreAsync(KlasowniaDbContext db, Guid workspaceId, Guid classId, int position,
        bool? archived, string name, string sourceId, string? metadata,
        IReadOnlyList<(Guid RowId, string Name, string SourceId, string? Metadata)> pupils, CancellationToken token)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(token);
        var workspace = await db.Workspaces.SingleAsync(w => w.Id == workspaceId, token);
        var stamp = WriteStamp.Advance(workspace, _clock);
        using var protector = db.ProtectRows(workspace, firstWrite: stamp.Revision == 1);
        new ClassWrites(db, _clock).Create(workspace.Id, protector, stamp, classId, position, archived, name, sourceId, metadata, pupils);
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
    }

    private async Task CreateAsync(Guid workspaceId)
    {
        await using var db = Open();
        await StoreAsync(db, workspaceId, _class, 7, true, ClassName, ClassSource,
            ClassMetadata, [(_first, PupilName, PupilSource, PupilMetadata), (_second, PupilName, PupilSource, null)], Token);
    }

    private async Task<bool> RenameAsync(Guid pupilId, long revision, string name)
    {
        await using var db = Open();
        await using var transaction = await db.Database.BeginTransactionAsync(Token);
        var workspace = await db.Workspaces.SingleAsync(w => w.Id == _workspace, Token);
        var writes = new ClassWrites(db, _clock);
        if (await writes.MatchPupilAsync(workspace.Id, _class, pupilId, revision, Token) is not { } pupil)
        {
            return false;
        }
        writes.Rename(workspace, pupil, name);
        await db.SaveChangesAsync(Token);
        await transaction.CommitAsync(Token);
        return true;
    }

    private async Task<bool> DeleteAsync(long confirmedCursor)
    {
        await using var db = Open();
        await using var transaction = await db.Database.BeginTransactionAsync(Token);
        var workspace = await db.Workspaces.SingleAsync(w => w.Id == _workspace, Token);
        var writes = new ClassWrites(db, _clock);
        if (await writes.MatchRosterAsync(workspace, _class, 1, confirmedCursor, Token) is not { } roster)
        {
            return false;
        }
        writes.Delete(workspace, roster.Parent, roster.Pupils);
        await db.SaveChangesAsync(Token);
        await transaction.CommitAsync(Token);
        return true;
    }

    [Fact]
    public async Task RosterRoundTripsExactStringsOrderAndExtensionsWithoutCleartextAsync()
    {
        await using var db = Open();
        await db.Database.OpenConnectionAsync(Token); // Keep the WAL available for inspection.
        await CreateAsync(_workspace);
        await db.VerifyKeysAsync();
        var workspace = await db.Workspaces.SingleAsync(Token);
        Assert.NotNull(workspace.WrappedKey);
        Assert.Equal(1, workspace.Cursor);
        Assert.Equal(1, _clock.Reads);
        using var protector = db.ProtectRows(workspace);
        var parent = await db.Classes.SingleAsync(Token);
        Assert.True(parent.Archived);
        Assert.Equal(7, parent.Position);
        Assert.Equal(1, parent.Revision);
        Assert.Equal(new RowAudit(_clock.Utc, _clock.Utc), parent.Audit);
        var cells = protector.ForClass(_class);
        Assert.Equal(ClassName, cells.Read("name", parent.NameCipher!));
        Assert.Equal(ClassSource, cells.Read("source-id", parent.SourceIdCipher!));
        Assert.Equal(ClassMetadata, cells.Read("metadata", parent.MetadataCipher!));
        var pupils = await db.ClassPupils.OrderBy(p => p.Position).ToListAsync(Token);
        Assert.Equal([_first, _second], pupils.Select(p => p.RowId));
        Assert.All(pupils, pupil =>
        {
            Assert.Equal(_class, pupil.ClassId);
            Assert.Equal(parent.Revision, pupil.Revision);
            Assert.Equal(parent.Audit, pupil.Audit);
            var fields = protector.ForPupil(_class, pupil.RowId);
            Assert.Equal(PupilName, fields.Read("name", pupil.NameCipher!));
            Assert.Equal(PupilSource, fields.Read("source-id", pupil.SourceIdCipher!));
        });
        Assert.Equal(PupilMetadata, protector.ForPupil(_class, _first).Read("metadata", pupils[0].MetadataCipher!));
        Assert.Null(pupils[1].MetadataCipher);
        byte[]?[] blobs = [parent.NameCipher, parent.SourceIdCipher, parent.MetadataCipher, pupils[0].NameCipher,
            pupils[0].SourceIdCipher, pupils[0].MetadataCipher, pupils[1].NameCipher, pupils[1].SourceIdCipher];
        Assert.Distinct(blobs.Select(blob => Convert.ToHexString(blob!, 0, 12)));

        var files = new[] { await File.ReadAllBytesAsync(PathName, Token), await File.ReadAllBytesAsync(PathName + "-wal", Token) };
        Assert.NotEmpty(files[1]);
        Assert.NotEmpty(_logs);
        foreach (var secret in new[] { "Synthetic class 4f91", "pupil e9dd", ClassSource, PupilSource, "private extension 1ffb", "extra 25cc" })
        {
            Assert.DoesNotContain(_logs, message => message.Contains(secret));
            foreach (var file in files)
            {
                Assert.Equal(-1, file.AsSpan().IndexOf(Encoding.UTF8.GetBytes(secret)));
                Assert.Equal(-1, file.AsSpan().IndexOf(Encoding.Unicode.GetBytes(secret)));
            }
        }
    }

    [Theory]
    [InlineData(null)]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ArchivePreservesOmittedAndExplicitFlagsWithoutDeletingContentAsync(bool? archived)
    {
        await using var write = Open();
        await StoreAsync(write, _workspace, _class, 0, archived, "", ClassSource,
            null, [(_first, PupilName, PupilSource, PupilMetadata)], Token);
        Assert.True(await RenameAsync(_first, 1, "renamed"));
        await using var db = Open();
        var parent = await db.Classes.SingleAsync(Token);
        Assert.Equal(archived, parent.Archived);
        Assert.Null(parent.MetadataCipher);
        Assert.Null(parent.Audit.DeletedUtc);
        var pupil = await db.ClassPupils.SingleAsync(Token);
        using var protector = db.ProtectRows(await db.Workspaces.SingleAsync(Token));
        var fields = protector.ForPupil(_class, _first);
        Assert.Equal(PupilSource, fields.Read("source-id", pupil.SourceIdCipher!));
        Assert.Equal(PupilMetadata, fields.Read("metadata", pupil.MetadataCipher!));
    }

    [Fact]
    public async Task SameInstantEditsConflictOnlyOnTheSamePupilAsync()
    {
        await CreateAsync(_workspace);
        var created = _clock.Utc;
        _clock.Utc = created.AddMinutes(2);
        Assert.True(await RenameAsync(_first, 1, ""));
        Assert.True(await RenameAsync(_second, 1, "   "));
        Assert.False(await RenameAsync(_first, 1, "stale"));
        Assert.False(await RenameAsync(Guid.NewGuid(), 0, "missing"));
        Assert.Equal(3, _clock.Reads);
        await using var db = Open();
        var workspace = await db.Workspaces.SingleAsync(Token);
        Assert.Equal(3, workspace.Cursor);
        using var protector = db.ProtectRows(workspace);
        var parent = await db.Classes.SingleAsync(Token);
        Assert.Equal(1, parent.Revision);
        Assert.Equal(new RowAudit(created, created), parent.Audit);
        var pupils = await db.ClassPupils.OrderBy(p => p.Position).ToListAsync(Token);
        Assert.Equal([2L, 3L], pupils.Select(p => p.Revision));
        Assert.Equal(["", "   "], pupils.Select(p => protector.ForPupil(_class, p.RowId).Read("name", p.NameCipher!)));
        Assert.All(pupils, pupil =>
        {
            Assert.Equal(new RowAudit(created, _clock.Utc), pupil.Audit);
            Assert.Equal(DateTimeKind.Utc, pupil.Audit.CreatedUtc.Kind);
            Assert.Equal(DateTimeKind.Utc, pupil.Audit.UpdatedUtc.Kind);
        });
    }

    [Fact]
    public async Task DeleteRejectsNewerChildrenThenClearsAllContentButKeepsEvidenceAsync()
    {
        await CreateAsync(_workspace);
        var created = _clock.Utc;
        Assert.True(await RenameAsync(_first, 1, "newer"));
        Assert.False(await DeleteAsync(1));
        await using (var other = Open())
        {
            await StoreAsync(other, _workspace, Guid.NewGuid(), 0, null,
                "other", "other", null, [], Token);
        }
        _clock.Utc = created.AddDays(1);
        Assert.True(await DeleteAsync(2));
        Assert.False(await RenameAsync(_first, 4, "resurrect"));
        Assert.Equal(4, _clock.Reads);
        await using var db = Open();
        var parent = await db.Classes.SingleAsync(c => c.RowId == _class, Token);
        Assert.Equal(4, parent.Revision);
        Assert.Equal(new RowAudit(created, _clock.Utc, _clock.Utc), parent.Audit);
        Assert.Equal(DateTimeKind.Utc, parent.Audit.DeletedUtc!.Value.Kind);
        Assert.Null(parent.NameCipher);
        Assert.Null(parent.SourceIdCipher);
        Assert.Null(parent.MetadataCipher);
        Assert.Null(parent.Position);
        Assert.Null(parent.Archived);
        var pupils = await db.ClassPupils.ToListAsync(Token);
        Assert.Equal(2, pupils.Count);
        Assert.All(pupils, pupil =>
        {
            Assert.Equal(parent.Revision, pupil.Revision);
            Assert.Equal(parent.Audit, pupil.Audit);
            Assert.Null(pupil.NameCipher);
            Assert.Null(pupil.SourceIdCipher);
            Assert.Null(pupil.MetadataCipher);
            Assert.Null(pupil.Position);
        });
    }

    [Fact]
    public async Task ConcurrentDeleteAndChildEditCannotBothCommitAsync()
    {
        await CreateAsync(_workspace);
        var results = await Task.WhenAll(Task.Run(() => DeleteAsync(1), Token),
            Task.Run(() => RenameAsync(_first, 1, "winner"), Token));
        Assert.NotEqual(results[0], results[1]);
        await using var db = Open();
        Assert.Equal(2, (await db.Workspaces.SingleAsync(Token)).Cursor);
        var parent = await db.Classes.SingleAsync(Token);
        var pupil = await db.ClassPupils.SingleAsync(p => p.RowId == _first, Token);
        Assert.Equal(results[0], parent.Audit.DeletedUtc.HasValue);
        Assert.Equal(results[0], pupil.Audit.DeletedUtc.HasValue);
        Assert.Equal(2, pupil.Revision);
    }

    [Fact]
    public async Task LivePupilCannotBeEditedUnderADeletedParentAsync()
    {
        await CreateAsync(_workspace);
        await using var db = Open();
        await db.Database.ExecuteSqlAsync($"UPDATE Classes SET DeletedUtc = {_clock.Utc}", Token);
        Assert.False(await RenameAsync(_first, 1, "orphan"));
        Assert.Equal(1, (await db.Workspaces.SingleAsync(Token)).Cursor);
    }

    [Fact]
    public async Task WorkspaceScopesAllowIdenticalIdsButForbidCrossWorkspaceParentsAndCellSwapsAsync()
    {
        await CreateAsync(_workspace);
        await using var db = Open();
        var otherId = Guid.NewGuid();
        db.Workspaces.Add(new Workspace(otherId));
        await db.SaveChangesAsync(Token);
        var error = await Assert.ThrowsAsync<SqliteException>(() => db.Database.ExecuteSqlAsync(
            $"UPDATE ClassPupils SET WorkspaceId = {otherId} WHERE RowId = {_first}", Token));
        Assert.Equal(787, error.SqliteExtendedErrorCode); // SQLITE_CONSTRAINT_FOREIGNKEY
        await CreateAsync(otherId);
        Assert.True(await RenameAsync(_first, 1, "changed"));
        db.ChangeTracker.Clear();
        var workspace = await db.Workspaces.SingleAsync(w => w.Id == _workspace, Token);
        var other = await db.Workspaces.SingleAsync(w => w.Id == otherId, Token);
        Assert.Equal(1, other.Cursor);
        using var protector = db.ProtectRows(workspace);
        using var otherProtector = db.ProtectRows(other);
        var pupil = await db.ClassPupils.SingleAsync(p => p.WorkspaceId == otherId && p.RowId == _first, Token);
        var blob = pupil.NameCipher!;
        var fields = otherProtector.ForPupil(_class, _first);
        Assert.Equal(PupilName, fields.Read("name", blob));
        Assert.ThrowsAny<CryptographicException>(() => protector.ForPupil(_class, _first).Read("name", blob));
        using var wrongKey = new RowProtector(otherId, workspace.OpenKey(_provider));
        using var wrongWorkspace = new RowProtector(_workspace, other.OpenKey(_provider));
        Assert.ThrowsAny<CryptographicException>(() => wrongKey.ForPupil(_class, _first).Read("name", blob));
        Assert.ThrowsAny<CryptographicException>(() => wrongWorkspace.ForPupil(_class, _first).Read("name", blob));
        Assert.ThrowsAny<CryptographicException>(() => fields.Read("source-id", blob));
        Assert.ThrowsAny<CryptographicException>(() => otherProtector.ForPupil(_class, _second).Read("name", blob));
        Assert.ThrowsAny<CryptographicException>(() => otherProtector.ForPupil(Guid.NewGuid(), _first).Read("name", blob));
        Assert.ThrowsAny<CryptographicException>(() => otherProtector.ForClass(_first).Read("name", blob));
        Assert.ThrowsAny<CryptographicException>(() => fields.Read("name", blob[..12]));
    }

    [Fact]
    public async Task LostEnvelopeStopsStartupAndLaterWritesCannotReplaceItAsync()
    {
        await CreateAsync(_workspace);
        await using var db = Open();
        await db.Database.ExecuteSqlRawAsync("UPDATE Workspaces SET WrappedKey = NULL", Token);
        await Assert.ThrowsAnyAsync<CryptographicException>(db.VerifyKeysAsync);
        await using var next = Open();
        await Assert.ThrowsAnyAsync<CryptographicException>(() =>
            StoreAsync(next, _workspace, Guid.NewGuid(), 2, null, "new", "new", null, [], Token));
        var workspace = await db.Workspaces.SingleAsync(Token);
        Assert.Null(workspace.WrappedKey);
        Assert.Equal(1, workspace.Cursor);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task DeleteRefusesMissingOrDamagedEnvelopeWithoutChangingAnyRowsAsync(bool missing)
    {
        await CreateAsync(_workspace);
        await using var db = Open();
        byte[]? damaged = missing ? null : RandomNumberGenerator.GetBytes(64);
        await db.Database.ExecuteSqlAsync($"UPDATE Workspaces SET WrappedKey = {damaged}", Token);
        var before = await SnapshotAsync(db);
        await Assert.ThrowsAnyAsync<CryptographicException>(() => DeleteAsync(1));
        Assert.Equal(before, await SnapshotAsync(db));
        Assert.Equal(1, _clock.Reads);
    }

    [Fact]
    public async Task LastSafeRevisionCommitsButTheNextWriteCannotAdvanceOrStampRowsAsync()
    {
        await CreateAsync(_workspace);
        await using var db = Open();
        await db.Database.ExecuteSqlAsync($"UPDATE Workspaces SET Cursor = {SyncCommand.MaxCounter - 1}", Token);
        Assert.True(await RenameAsync(_first, 1, "last"));
        Assert.Equal(SyncCommand.MaxCounter, (await db.Workspaces.SingleAsync(Token)).Cursor);
        var before = await SnapshotAsync(db);
        await Assert.ThrowsAsync<InvalidOperationException>(() => RenameAsync(_second, 1, "overflow"));
        Assert.Equal(before, await SnapshotAsync(db));
        Assert.Equal(2, _clock.Reads);
    }

    private static Task<List<string>> SnapshotAsync(KlasowniaDbContext db) => db.Database.SqlQueryRaw<string>("""
        SELECT json_array(Cursor, hex(WrappedKey)) FROM Workspaces
        UNION ALL
        SELECT json_array(RowId, Position, Archived, Revision, CreatedUtc, UpdatedUtc, DeletedUtc,
                          hex(NameCipher), hex(SourceIdCipher), hex(MetadataCipher)) FROM Classes
        UNION ALL
        SELECT json_array(RowId, Position, ClassId, Revision, CreatedUtc, UpdatedUtc, DeletedUtc,
                          hex(NameCipher), hex(SourceIdCipher), hex(MetadataCipher)) FROM ClassPupils
        ORDER BY 1
        """).ToListAsync(Token);

    [Fact]
    public async Task FailedPupilInsertRollsBackParentCursorAndFirstKeyAsync()
    {
        await using var db = Open();
        await db.Database.ExecuteSqlRawAsync("""
            CREATE TRIGGER reject_second BEFORE INSERT ON ClassPupils WHEN NEW.Position = 1
            BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END;
            """, Token);
        await Assert.ThrowsAsync<DbUpdateException>(() => CreateAsync(_workspace));
        var workspace = await db.Workspaces.SingleAsync(Token);
        Assert.Null(workspace.WrappedKey);
        Assert.Equal(0, workspace.Cursor);
        Assert.False(await db.Classes.AnyAsync(Token));
        Assert.False(await db.ClassPupils.AnyAsync(Token));
    }

    private sealed class Clock : TimeProvider
    {
        public DateTime Utc { get; set; } = new(2026, 11, 3, 10, 15, 23, DateTimeKind.Utc);
        public int Reads { get; private set; }

        public override DateTimeOffset GetUtcNow()
        {
            Reads++;
            return Utc;
        }
    }
}
