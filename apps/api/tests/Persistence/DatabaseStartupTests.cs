using System.Net;
using System.Security.Cryptography;
using System.Text;
using Klasownia.Api.Classes;
using Klasownia.Api.Tests.Support;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Klasownia.Api.Tests.Persistence;

public sealed class DatabaseStartupTests : IDisposable
{
    private const string Secret = "Synthetic teaching payload 04c91";
    private readonly DirectoryInfo _directory = Directory.CreateTempSubdirectory();
    private string KeysPath => _directory.CreateSubdirectory("keys").FullName;
    private string ConnectionString => new SqliteConnectionStringBuilder
    {
        DataSource = Path.Combine(_directory.FullName, "test.db"),
        Pooling = false,
    }.ToString();

    public void Dispose() => _directory.Delete(recursive: true);

    [Fact]
    public async Task FreshStartupMigratesAndTwoRestartsPreserveWorkspacesAsync()
    {
        await StartAndCheckHealthAsync();
        Assert.Equal("wal", Execute("PRAGMA journal_mode;"));
        Assert.Equal(3L, Execute("""
            SELECT COUNT(*) FROM __EFMigrationsHistory;
            """));
        Assert.Equal(0L, Execute("SELECT COUNT(*) FROM sqlite_schema WHERE name = 'Documents';"));
        Execute("""
            INSERT INTO Workspaces (Id, Generation, Cursor, MinimumCursor, CreatedAt) VALUES
                ('f721206a-aeb7-4e16-a4fb-472ca3241fa3', 7, 0, 0, '2026-01-01 12:00:00+00:00'),
                ('def65e24-7faf-45db-b5e2-be425af62297', 3, 0, 0, '2026-01-02 12:00:00+00:00');
            """);
        const string query = """
            SELECT group_concat(Id || ':' || Generation || ':' || CreatedAt ORDER BY Id) FROM Workspaces;
            """;
        var before = Execute(query);
        Assert.IsType<string>(before);
        Assert.Equal("delete", Execute("PRAGMA journal_mode=DELETE;"));

        for (var restart = 0; restart < 2; restart++)
        {
            await StartAndCheckHealthAsync();
            Assert.Equal(before, Execute(query));
            Assert.Equal("wal", Execute("PRAGMA journal_mode;"));
        }
    }

    [Fact]
    public async Task UpgradeKeepsExistingSessionsAndInvalidatesLegacyInvitationsAsync()
    {
        var options = new DbContextOptionsBuilder<KlasowniaDbContext>().UseSqlite(ConnectionString).Options;
        await using (var db = new KlasowniaDbContext(options, new EphemeralDataProtectionProvider()))
        {
            await db.Database.MigrateAsync("20261217124753_Initial", TestContext.Current.CancellationToken);
        }
        Execute("""
            INSERT INTO Workspaces (Id, Generation, Cursor, MinimumCursor, CreatedAt)
                VALUES ('F721206A-AEB7-4E16-A4FB-472CA3241FA3', 7, 0, 0, '2026-01-01 12:00:00+00:00');
            INSERT INTO DeviceSessions (Id, WorkspaceId, CreatedAt)
                SELECT 'DEF65E24-7FAF-45DB-B5E2-BE425AF62297', Id, CreatedAt FROM Workspaces;
            INSERT INTO Pairings (Id, CodeHash, RequesterHash, ExpiresUtc, ApprovedById)
                SELECT '790CE462-CB50-432E-A8DC-8D76C8977F9D', randomblob(32), randomblob(32), '2030-01-01', Id
                FROM DeviceSessions;
            """);
        const string query = """
            SELECT w.Id || w.Generation || d.Id || d.CreatedAt
            FROM Workspaces w JOIN DeviceSessions d ON d.WorkspaceId = w.Id
            """;
        var before = Assert.IsType<string>(Execute(query));
        await StartAndCheckHealthAsync();
        Assert.Equal(before, Execute(query + " WHERE d.ProtectedName IS NULL AND d.IsPaired = 0;"));
        Assert.Equal(0L, Execute("SELECT COUNT(*) FROM Pairings;"));
    }

    [Fact]
    public async Task ConflictingSchemaStopsStartupAndPreservesExistingDataAsync()
    {
        Execute("CREATE TABLE Workspaces (Legacy TEXT); INSERT INTO Workspaces VALUES ('keep');");
        await using var factory = new ApiFactory(ConnectionString, KeysPath);

        var error = Assert.Throws<SqliteException>(() => factory.CreateClient());

        Assert.Contains("already exists", error.Message);
        Assert.Equal("keep", Execute("SELECT Legacy FROM Workspaces;"));
        Assert.Equal(0L, Execute("SELECT COUNT(*) FROM __EFMigrationsHistory;"));
    }

    [Fact]
    public async Task MissingConfigurationStopsStartupAsync()
    {
        await using var factory = new ApiFactory("", KeysPath);
        var error = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains("ConnectionStrings:Klasownia", error.Message);
    }

    [Fact]
    public async Task UnsupportedWalStopsStartupAsync()
    {
        await using var factory = new ApiFactory("Data Source=:memory:;Pooling=False", KeysPath);
        var error = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains("WAL", error.Message);
    }

    [Fact]
    public async Task HealthReturnsUnavailableWithoutDatabaseDetailsAsync()
    {
        await using var factory = new ApiFactory(ConnectionString, KeysPath);
        using var client = factory.CreateClient();
        Execute("DROP TABLE Workspaces;");

        var token = TestContext.Current.CancellationToken;
        using var response = await client.GetAsync("/api/health", token);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Empty(await response.Content.ReadAsStringAsync(token));
    }

    [Fact]
    public async Task UnknownMigrationStopsStartupWithoutReplacingTheDatabaseAsync()
    {
        Execute("""
            CREATE TABLE __EFMigrationsHistory (MigrationId TEXT PRIMARY KEY, ProductVersion TEXT NOT NULL);
            INSERT INTO __EFMigrationsHistory VALUES ('20261214164758_InitialWorkspace', '10.0.16');
            CREATE TABLE Documents (Value TEXT);
            INSERT INTO Documents VALUES ('keep');
            """);
        await using var factory = new ApiFactory(ConnectionString, KeysPath);
        var error = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains("unknown", error.Message);
        Assert.Equal("keep", Execute("SELECT Value FROM Documents;"));
        Assert.Equal(1L, Execute("SELECT COUNT(*) FROM __EFMigrationsHistory;"));
        Assert.Equal(0L, Execute("SELECT COUNT(*) FROM sqlite_schema WHERE name = 'Classes';"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task MissingOrDamagedEmailLookupKeyCannotBeReplacedWhenAddressesAreLinkedAsync(bool missing)
    {
        await StartAndCheckHealthAsync();
        Execute("""
            INSERT INTO Workspaces (Id, Generation, Cursor, MinimumCursor, CreatedAt, EmailHash) VALUES
                ('F721206A-AEB7-4E16-A4FB-472CA3241FA3', 7, 0, 0, '2026-01-01 12:00:00+00:00', randomblob(32));
            """);
        Execute(missing ? "DELETE FROM EmailLookupKeys;" : "UPDATE EmailLookupKeys SET WrappedKey = randomblob(48);");
        const string query = "SELECT hex(EmailHash) || ':' || hex((SELECT WrappedKey FROM EmailLookupKeys)) FROM Workspaces;";
        var before = Assert.IsType<string>(Execute(query));
        await using var factory = new ApiFactory(ConnectionString, KeysPath);
        Assert.ThrowsAny<CryptographicException>(() => factory.CreateClient());
        Assert.Equal(before, Execute(query));
    }

    [Fact]
    public async Task MissingKeyConfigurationStopsStartupAsync()
    {
        await using var factory = new ApiFactory(ConnectionString, "");
        var error = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains("DataProtection:KeysPath", error.Message);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task MissingOrUnrelatedRingFailsWithoutChangingClassesAsync(bool unrelated)
    {
        var log = new TestLog();
        await using (var factory = new ApiFactory(ConnectionString, KeysPath, log))
        {
            await SaveClassAsync(factory);
        }

        var stored = Assert.IsType<byte[]>(Execute("SELECT NameCipher FROM Classes;"));
        Assert.DoesNotContain(Secret, Encoding.UTF8.GetString(stored));
        var file = await File.ReadAllBytesAsync(Path.Combine(_directory.FullName, "test.db"), TestContext.Current.CancellationToken);
        Assert.DoesNotContain(Secret, Encoding.UTF8.GetString(file));
        var envelope = Assert.IsType<byte[]>(Execute("SELECT WrappedKey FROM Workspaces;"));
        var otherKeys = _directory.CreateSubdirectory("other");
        if (unrelated)
        {
            DataProtectionProvider.Create(otherKeys).CreateProtector("test").Protect("unrelated");
        }

        await using (var factory = new ApiFactory(ConnectionString, otherKeys.FullName, log))
        {
            Assert.ThrowsAny<CryptographicException>(() => factory.CreateClient());
        }

        Assert.Equal(envelope, Assert.IsType<byte[]>(Execute("SELECT WrappedKey FROM Workspaces;")));
        Assert.Equal(stored, Assert.IsType<byte[]>(Execute("SELECT NameCipher FROM Classes;")));
        await using (var factory = new ApiFactory(ConnectionString, KeysPath, log))
        {
            await AssertReadableAsync(factory, 1);
        }
        Assert.NotEmpty(log.Messages);
        Assert.DoesNotContain(log.Messages, message => message.Contains(Secret));
    }

    [Fact]
    public async Task LosingOnlyTheNewerKeyBlocksStartupUntilRestoredAsync()
    {
        Guid newerKey;
        await using (var first = new ApiFactory(ConnectionString, KeysPath))
        {
            await SaveClassAsync(first);
            var manager = first.Services.GetRequiredService<IKeyManager>();
            Assert.Single(manager.GetAllKeys());
            var now = DateTimeOffset.UtcNow;
            newerKey = manager.CreateNewKey(now, now.AddDays(90)).KeyId;
        }

        await using (var second = new ApiFactory(ConnectionString, KeysPath))
        {
            await SaveClassAsync(second);
            await AssertReadableAsync(second, 2);
        }
        const string query = """
            SELECT group_concat(hex(WrappedKey) || hex(NameCipher) ORDER BY WorkspaceId)
            FROM Workspaces JOIN Classes ON Workspaces.Id = WorkspaceId;
            """;
        var before = Assert.IsType<string>(Execute(query));
        var keyFile = Path.Combine(KeysPath, $"key-{newerKey}.xml");
        var backup = Path.Combine(_directory.FullName, "backup.xml");
        File.Move(keyFile, backup);
        Assert.Single(Directory.GetFiles(KeysPath, "key-*.xml"));
        await using (var broken = new ApiFactory(ConnectionString, KeysPath))
        {
            Assert.ThrowsAny<CryptographicException>(() => broken.CreateClient());
        }

        File.Move(backup, keyFile);
        await using var restored = new ApiFactory(ConnectionString, KeysPath);
        await AssertReadableAsync(restored, 2);
        Assert.Equal(before, Execute(query));
    }

    [Fact]
    public async Task MissingEnvelopeWithStoredClassCannotBeReplacedAsync()
    {
        await using (var factory = new ApiFactory(ConnectionString, KeysPath))
        {
            await SaveClassAsync(factory);
        }
        Execute("UPDATE Workspaces SET WrappedKey = NULL;");

        await using var broken = new ApiFactory(ConnectionString, KeysPath);
        Assert.ThrowsAny<CryptographicException>(() => broken.CreateClient());
        Assert.Equal(DBNull.Value, Execute("SELECT WrappedKey FROM Workspaces;"));
    }

    private static async Task SaveClassAsync(ApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var workspace = new Workspace(Guid.NewGuid()) { CreatedAt = DateTimeOffset.UtcNow };
        db.Workspaces.Add(workspace);
        var stamp = WriteStamp.Advance(workspace, TimeProvider.System);
        using var protector = db.ProtectRows(workspace, firstWrite: stamp.Revision == 1);
        new ClassWrites(db, TimeProvider.System).Create(workspace.Id, protector, stamp, Guid.NewGuid(), 0, null, Secret, "class", null, []);
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);
    }

    private static async Task AssertReadableAsync(ApiFactory factory, int count)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var token = TestContext.Current.CancellationToken;
        var workspaces = await db.Workspaces.ToDictionaryAsync(w => w.Id, token);
        var classes = await db.Classes.ToListAsync(token);
        Assert.Equal(count, classes.Count);
        foreach (var row in classes)
        {
            using var protector = db.ProtectRows(workspaces[row.WorkspaceId]);
            Assert.Equal(Secret, ClassRows.Read(row, protector).Name);
        }
    }

    private async Task StartAndCheckHealthAsync()
    {
        await using var factory = new ApiFactory(ConnectionString, KeysPath);
        using var client = factory.CreateClient();
        var status = await client.GetStringAsync("/api/health", TestContext.Current.CancellationToken);
        Assert.Equal("Healthy", status);
    }

    private object? Execute(string sql)
    {
        using var connection = new SqliteConnection(ConnectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        return command.ExecuteScalar();
    }
}
