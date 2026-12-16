using System.Net;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Klasownia.Api.Tests;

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
        Assert.Equal(1L, Execute("""
            SELECT COUNT(*) FROM __EFMigrationsHistory WHERE MigrationId = '20261214164758_InitialWorkspace';
            """));
        Execute("""
            INSERT INTO Workspaces (Id, Generation, CreatedAt) VALUES
                ('f721206a-aeb7-4e16-a4fb-472ca3241fa3', 7, '2026-01-01 12:00:00+00:00'),
                ('def65e24-7faf-45db-b5e2-be425af62297', 3, '2026-01-02 12:00:00+00:00');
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
    public async Task InitialMigrationWithWorkspaceUpgradesWithoutLosingMetadataAsync()
    {
        var token = TestContext.Current.CancellationToken;
        var options = new DbContextOptionsBuilder<KlasowniaDbContext>().UseSqlite(ConnectionString).Options;
        await using (var db = new KlasowniaDbContext(options, new EphemeralDataProtectionProvider()))
        {
            await db.GetService<IMigrator>().MigrateAsync("20261214164758_InitialWorkspace", token);
        }
        Execute("""
            INSERT INTO Workspaces (Id, Generation, CreatedAt) VALUES
                ('F721206A-AEB7-4E16-A4FB-472CA3241FA3', 7, '2026-01-01 12:00:00+00:00');
            """);

        await StartAndCheckHealthAsync();

        Assert.Equal(1L, Execute("""
            SELECT COUNT(*) FROM Workspaces WHERE Id = 'F721206A-AEB7-4E16-A4FB-472CA3241FA3'
                AND Generation = 7 AND CreatedAt = '2026-01-01 12:00:00+00:00' AND WrappedKey IS NULL
                AND RecoveryKeyHash IS NULL AND EmailHash IS NULL;
            """));

        await using (var factory = new ApiFactory(ConnectionString, KeysPath))
        {
            await using var scope = factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            var workspace = await db.Workspaces.SingleAsync(token);
            using var documents = db.DocumentsFor(workspace);
            workspace.Cursor++;
            var payload = Encoding.UTF8.GetBytes(Secret);
            db.Documents.Add(documents.CreateReplacement("timer", payload));
            db.Documents.Add(documents.CreateReplacement("class:demo", payload));
            await db.SaveChangesAsync(token);
        }

        await using var restarted = new ApiFactory(ConnectionString, KeysPath);
        await AssertReadableAsync(restarted, "class:demo", "timer");
    }

    [Fact]
    public async Task RestartReadsIndependentV1DocumentWithExactKeyAsync()
    {
        var token = TestContext.Current.CancellationToken;
        var id = Guid.NewGuid();
        const string key = "class:Żółć:AbC";
        var payload = Encoding.UTF8.GetBytes(Secret);
        await using (var factory = new ApiFactory(ConnectionString, KeysPath))
        {
            await using var scope = factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            var provider = scope.ServiceProvider.GetRequiredService<IDataProtectionProvider>();
            var nonce = RandomNumberGenerator.GetBytes(12);
            var tag = new byte[16];
            var ciphertext = new byte[payload.Length];
            var raw = RandomNumberGenerator.GetBytes(32);
            byte[] envelope;
            try
            {
                envelope = provider.CreateProtector("WorkspaceKey.v1", id.ToString("D")).Protect(raw);
                using var cipher = new AesGcm(raw, 16);
                cipher.Encrypt(nonce, payload, ciphertext, tag, Encoding.UTF8.GetBytes($"Document.v1:{id:D}:{key}"));
            }
            finally
            {
                CryptographicOperations.ZeroMemory(raw);
            }
            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO Workspaces (Id, Generation, CreatedAt, Cursor, WrappedKey)
                    VALUES ({id}, 0, {DateTimeOffset.UtcNow}, 7, {envelope});
                INSERT INTO Documents (WorkspaceId, Key, Version, Revision, Nonce, Tag, Ciphertext)
                    VALUES ({id}, {key}, 1, 4, {nonce}, {tag}, {ciphertext});
                """, token);
            await SaveDocumentAsync(factory);
        }

        await using var restarted = new ApiFactory(ConnectionString, KeysPath);
        await using var check = restarted.Services.CreateAsyncScope();
        var stored = check.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var workspace = await stored.Workspaces.SingleAsync(w => w.Id == id, token);
        using var documents = stored.DocumentsFor(workspace);
        var row = await documents.Rows.SingleAsync(token);
        Assert.Equal(4, row.Revision);
        Assert.Equal(payload, documents.Read(row));
    }

    [Fact]
    public async Task SyncUpgradeStartsPopulatedWorkspacesAtOneWithoutReencryptingDocumentsAsync()
    {
        var token = TestContext.Current.CancellationToken;
        await using (var factory = new ApiFactory(ConnectionString, KeysPath))
        {
            await SaveDocumentAsync(factory);
            await using var scope = factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            db.Workspaces.Add(new Workspace(Guid.NewGuid()) { CreatedAt = DateTimeOffset.UtcNow });
            await db.SaveChangesAsync(token);
            await db.GetService<IMigrator>().MigrateAsync("20261214191607_EmailCodes", token);
        }
        const string query = "SELECT hex(Ciphertext) || hex(Tag) || hex(Nonce) FROM Documents;";
        var encrypted = Assert.IsType<string>(Execute(query));
        await using var upgraded = new ApiFactory(ConnectionString, KeysPath);
        await AssertReadableAsync(upgraded, "gramy:initial");
        Assert.Equal(encrypted, Execute(query));
        Assert.Equal(1L, Execute("SELECT Cursor FROM Workspaces WHERE WrappedKey IS NOT NULL;"));
        Assert.Equal(0L, Execute("SELECT Cursor FROM Workspaces WHERE WrappedKey IS NULL;"));
        Assert.Equal(1L, Execute("SELECT Revision FROM Documents WHERE Version = 1;"));
    }

    [Fact]
    public async Task PopulatedTombstoneDatabaseUpgradesWithEmptyClassTablesAndPreservedStateAsync()
    {
        var token = TestContext.Current.CancellationToken;
        var mutationId = Guid.NewGuid();
        var hash = SHA256.HashData("Synthetic receipt 04c91"u8);
        var deletedUtc = new DateTime(2026, 12, 15, 10, 30, 0, DateTimeKind.Utc);
        Guid workspaceId;
        await using (var factory = new ApiFactory(ConnectionString, KeysPath))
        {
            // Downgrade the empty schema to DocumentTombstones, then populate rows for the fresh upgrade.
            await using (var scope = factory.Services.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
                await db.GetService<IMigrator>().MigrateAsync("20261214211723_DocumentTombstones", token);
            }
            await SaveDocumentAsync(factory);
            await using (var scope = factory.Services.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
                var workspace = await db.Workspaces.SingleAsync(token);
                workspaceId = workspace.Id;
                workspace.Generation = 7;
                using var documents = db.DocumentsFor(workspace);
                workspace.Cursor++;
                db.Documents.Add(documents.CreateTombstone("timer:removed", deletedUtc));
                db.AddReceipt(workspace, mutationId, hash, deletedUtc);
                await db.SaveChangesAsync(token);
            }
        }

        var beforeEnvelope = Assert.IsType<byte[]>(Execute("SELECT WrappedKey FROM Workspaces;"));
        var beforeCiphertext = Assert.IsType<byte[]>(Execute("""
            SELECT Ciphertext FROM Documents WHERE Key = 'gramy:initial';
            """));

        await StartAndCheckHealthAsync();

        Assert.Equal(0L, Execute("SELECT COUNT(*) FROM Classes;"));
        Assert.Equal(0L, Execute("SELECT COUNT(*) FROM ClassPupils;"));

        await using var upgraded = new ApiFactory(ConnectionString, KeysPath);
        await using var check = upgraded.Services.CreateAsyncScope();
        var stored = check.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var workspaceAfter = await stored.Workspaces.SingleAsync(token);
        Assert.Equal(workspaceId, workspaceAfter.Id);
        Assert.Equal(7L, workspaceAfter.Generation);
        Assert.Equal(2L, workspaceAfter.Cursor);
        Assert.Equal(beforeEnvelope, Assert.IsType<byte[]>(workspaceAfter.WrappedKey));
        using var documentsAfter = stored.DocumentsFor(workspaceAfter);
        var live = await documentsAfter.Rows.SingleAsync(d => d.DeletedUtc == null, token);
        Assert.Equal("gramy:initial", live.Key);
        Assert.Equal(1, live.Version);
        Assert.Equal(1, live.Revision);
        Assert.Equal(beforeCiphertext, live.Ciphertext);
        Assert.Equal(Encoding.UTF8.GetBytes(Secret), documentsAfter.Read(live));
        var tombstone = await documentsAfter.Rows.SingleAsync(d => d.DeletedUtc != null, token);
        Assert.Equal("timer:removed", tombstone.Key);
        Assert.Equal(2, tombstone.Revision);
        Assert.NotNull(tombstone.DeletedUtc);
        Assert.Equal(deletedUtc, tombstone.DeletedUtc.Value);
        Assert.Empty(tombstone.Nonce);
        Assert.Empty(tombstone.Tag);
        Assert.Empty(tombstone.Ciphertext);
        var receipt = await stored.CheckReceiptAsync(workspaceAfter.Id, mutationId, hash, token);
        Assert.True(receipt.HasValue);
        Assert.Equal(2L, receipt.Value.Cursor);
        Assert.True(receipt.Value.Matches);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task MissingOrDamagedEmailLookupKeyCannotBeReplacedWhenAddressesAreLinkedAsync(bool missing)
    {
        await StartAndCheckHealthAsync();
        Execute("""
            INSERT INTO Workspaces (Id, Generation, CreatedAt, EmailHash) VALUES
                ('F721206A-AEB7-4E16-A4FB-472CA3241FA3', 7, '2026-01-01 12:00:00+00:00', randomblob(32));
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
    public async Task MissingOrUnrelatedRingFailsWithoutChangingDocumentsAsync(bool unrelated)
    {
        var log = new TestLog();
        await using (var factory = new ApiFactory(ConnectionString, KeysPath, log))
        {
            await SaveDocumentAsync(factory);
        }

        var stored = Assert.IsType<byte[]>(Execute("SELECT Ciphertext FROM Documents;"));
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
        Assert.Equal(stored, Assert.IsType<byte[]>(Execute("SELECT Ciphertext FROM Documents;")));
        await using (var factory = new ApiFactory(ConnectionString, KeysPath, log))
        {
            await AssertReadableAsync(factory, "gramy:initial");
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
            await SaveDocumentAsync(first);
            var manager = first.Services.GetRequiredService<IKeyManager>();
            Assert.Single(manager.GetAllKeys());
            var now = DateTimeOffset.UtcNow;
            newerKey = manager.CreateNewKey(now, now.AddDays(90)).KeyId;
        }

        await using (var second = new ApiFactory(ConnectionString, KeysPath))
        {
            await SaveDocumentAsync(second);
            await AssertReadableAsync(second, "gramy:initial", "gramy:initial");
        }
        const string query = """
            SELECT group_concat(hex(WrappedKey) || hex(Nonce) || hex(Tag) || hex(Ciphertext) ORDER BY WorkspaceId)
            FROM Workspaces JOIN Documents ON Workspaces.Id = WorkspaceId;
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
        await AssertReadableAsync(restored, "gramy:initial", "gramy:initial");
        Assert.Equal(before, Execute(query));
    }

    [Fact]
    public async Task MissingEnvelopeWithStoredDocumentCannotBeReplacedAsync()
    {
        await using (var factory = new ApiFactory(ConnectionString, KeysPath))
        {
            await SaveDocumentAsync(factory);
        }
        Execute("UPDATE Workspaces SET WrappedKey = NULL;");

        await using var broken = new ApiFactory(ConnectionString, KeysPath);
        Assert.ThrowsAny<CryptographicException>(() => broken.CreateClient());
        Assert.Equal(DBNull.Value, Execute("SELECT WrappedKey FROM Workspaces;"));
    }

    private static async Task SaveDocumentAsync(ApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var workspace = new Workspace(Guid.NewGuid()) { CreatedAt = DateTimeOffset.UtcNow };
        db.Workspaces.Add(workspace);
        using var documents = db.DocumentsFor(workspace);
        workspace.Cursor++;
        db.Documents.Add(documents.CreateReplacement("gramy:initial", Encoding.UTF8.GetBytes(Secret)));
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);
    }

    private static async Task AssertReadableAsync(ApiFactory factory, params string[] expectedKeys)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var token = TestContext.Current.CancellationToken;
        var workspaces = await db.Workspaces.ToDictionaryAsync(w => w.Id, token);
        var documents = await db.Documents.ToListAsync(token);
        Assert.Equal(expectedKeys, documents.Select(document => document.Key).Order(StringComparer.Ordinal));
        foreach (var document in documents)
        {
            using var storage = db.DocumentsFor(workspaces[document.WorkspaceId]);
            Assert.Equal(Encoding.UTF8.GetBytes(Secret), storage.Read(document));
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
