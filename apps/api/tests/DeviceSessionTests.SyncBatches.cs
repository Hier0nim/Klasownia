using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Klasownia.Api.Tests;

public sealed partial class DeviceSessionTests
{
    private sealed record Removal(string Key, long ExpectedRevision, bool Deleted = true);
    private sealed record BatchSave(Guid WorkspaceId, Guid MutationId, long Generation, long BaseCursor, object[] Changes);

    private static BatchSave Batch(Guid workspaceId, long cursor, params object[] changes) =>
        new(workspaceId, Guid.NewGuid(), 0, cursor, changes);

    [Fact]
    public async Task BatchSizeLimitRejectsTheEntireOversizedSaveAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var edits = Enumerable.Range(1, 257).Select(i => new Edit($"class:{i}", 0, 1, "{}")).ToArray();
        var oversized = Replace(id) with { Changes = edits };
        using var rejected = await client.PostAsJsonAsync(Mutations, oversized, Token);
        Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
        var accepted = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, Replace(id) with { Changes = edits[..256] }, Token));
        Assert.Equal(1, accepted.GetProperty("cursor").GetInt64());
        Assert.Equal(256, accepted.GetProperty("revisions").GetArrayLength());
    }

    [Fact]
    public async Task IncrementalReadIncludesDeletedKeysWhileFullReadReturnsOnlyLiveRowsAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var writer = await SyncClientAsync(id);
        using var reader = await SyncClientAsync(id);
        const string removed = "class:A:7 ";
        const string kept = "class:a:7 ";
        var first = Batch(id, 0, new Edit(removed, 0, 1, "{\"id\":\"A:7 \"}"),
            new Edit(kept, 0, 1, "{\"id\":\"a:7 \"}"), new Edit("index", 0, 1, "{\"classes\":[\"A:7 \",\"a:7 \"]}"));
        await SyncJsonAsync(writer.PostAsJsonAsync(Mutations, first, Token));
        const string index = "{\"classes\":[\"a:7 \"]}";
        var second = Batch(id, 1, new Edit("index", 1, 1, index), new Removal(removed, 1));
        var saved = await SyncJsonAsync(writer.PostAsJsonAsync(Mutations, second, Token));
        Assert.Equal(2, saved.GetProperty("cursor").GetInt64());
        var revisions = saved.GetProperty("revisions").EnumerateArray().ToArray();
        Assert.Equal(["index", removed], revisions.Select(r => r.GetProperty("key").GetString()));
        Assert.All(revisions, r => Assert.Equal(2, r.GetProperty("revision").GetInt64()));

        var delta = await SyncJsonAsync(reader.GetAsync(Documents(id) + "&after=1", Token));
        Assert.Equal(2, delta.GetProperty("cursor").GetInt64());
        var rows = delta.GetProperty("documents").EnumerateArray().ToDictionary(r => r.GetProperty("key").GetString()!);
        Assert.Equal(2, rows.Count);
        Assert.Equal(index, rows["index"].GetProperty("contents").GetString());
        Assert.Equal(2, rows["index"].GetProperty("revision").GetInt64());
        Assert.True(rows[removed].GetProperty("deleted").GetBoolean());
        Assert.Equal(2, rows[removed].GetProperty("revision").GetInt64());
        Assert.False(rows[removed].TryGetProperty("contents", out _));
        Assert.False(rows[removed].TryGetProperty("version", out _));
        var full = await SyncJsonAsync(reader.GetAsync(Documents(id), Token));
        Assert.Equal(2, full.GetProperty("cursor").GetInt64());
        Assert.Equal([kept, "index"], full.GetProperty("documents").EnumerateArray()
            .Select(r => r.GetProperty("key").GetString()).Order(StringComparer.Ordinal));
        var later = await SyncJsonAsync(reader.GetAsync(Documents(id) + "&after=2", Token));
        Assert.Empty(later.GetProperty("documents").EnumerateArray());
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var marker = await db.Documents.SingleAsync(d => d.Key == removed, Token);
        Assert.Empty(marker.Ciphertext);
        Assert.Empty(marker.Nonce);
        Assert.Empty(marker.Tag);
        Assert.NotNull(marker.DeletedUtc);
    }

    [Fact]
    public async Task OneStaleDeletionRejectsTheWholeSaveWithoutWritingAReceiptAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var initial = Batch(id, 0, new Edit("index", 0, 1, "{}"), new Edit("class:a", 0, 1, "{}"));
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, initial, Token));
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, Replace(id, "class:a", "{\"id\":\"a\"}", 1), Token));
        var stale = Batch(id, 1, new Edit("index", 1, 1, "{\"classes\":[]}"),
            new Edit("timer", 0, 1, "{}"), new Removal("class:a", 1));
        var error = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, stale, Token), HttpStatusCode.Conflict);
        var conflict = Assert.Single(error.GetProperty("conflicts").EnumerateArray());
        Assert.Equal("class:a", conflict.GetProperty("key").GetString());
        Assert.Equal(2, conflict.GetProperty("revision").GetInt64());
        Assert.False(conflict.GetProperty("deleted").GetBoolean());
        var snapshot = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        Assert.Equal(2, snapshot.GetProperty("cursor").GetInt64());
        var rows = snapshot.GetProperty("documents").EnumerateArray().ToDictionary(r => r.GetProperty("key").GetString()!);
        Assert.Equal(2, rows.Count);
        Assert.Equal("{}", rows["index"].GetProperty("contents").GetString());
        Assert.Equal(2, rows["class:a"].GetProperty("revision").GetInt64());
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.False(await db.MutationReceipts.AnyAsync(r => r.MutationId == stale.MutationId, Token));
    }

    [Fact]
    public async Task TombstonesRejectStaleEditsAndNewKeysUntilTheirRevisionIsExplicitlyMatchedAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var initial = Batch(id, 0, new Edit("cabinet:x", 0, 1, "{}"), new Edit("locker:x", 0, 1, "{}"));
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, initial, Token));
        var deletion = Batch(id, 1, new Removal("cabinet:x", 1), new Removal("locker:x", 1));
        var original = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, deletion, Token));
        var stale = Batch(id, 1, new Edit("cabinet:x", 1, 1, "{}"), new Edit("locker:x", 0, 1, "{}"));
        var error = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, stale, Token), HttpStatusCode.Conflict);
        var conflicts = error.GetProperty("conflicts").EnumerateArray().ToArray();
        Assert.Equal(["cabinet:x", "locker:x"], conflicts.Select(c => c.GetProperty("key").GetString()));
        Assert.All(conflicts, c =>
        {
            Assert.Equal(2, c.GetProperty("revision").GetInt64());
            Assert.True(c.GetProperty("deleted").GetBoolean());
        });
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, Replace(id, "cabinet:x", "{}", 2), Token));
        var replay = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, deletion, Token));
        Assert.Equal(original.GetRawText(), replay.GetRawText());
        var different = deletion with { Changes = [new Edit("cabinet:x", 1, 1, "{}"), new Removal("locker:x", 1)] };
        var denied = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, different, Token), HttpStatusCode.Conflict);
        Assert.Equal("mutationIdReused", denied.GetProperty("code").GetString());
        var delta = await SyncJsonAsync(client.GetAsync(Documents(id) + "&after=1", Token));
        Assert.Equal(3, delta.GetProperty("cursor").GetInt64());
        var rows = delta.GetProperty("documents").EnumerateArray().ToDictionary(r => r.GetProperty("key").GetString()!);
        Assert.Equal(3, rows["cabinet:x"].GetProperty("revision").GetInt64());
        Assert.Equal("{}", rows["cabinet:x"].GetProperty("contents").GetString());
        Assert.True(rows["locker:x"].GetProperty("deleted").GetBoolean());
    }

    [Fact]
    public async Task FailedBatchCommitRollsBackReplacementsMarkersAndReceiptAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        var initial = Batch(id, 0, new Edit("index", 0, 1, "{}"), new Edit("class:a", 0, 1, "{}"));
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, initial, Token));
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        // Fail only at commit, after SQLite has written every row in the transaction.
        await db.Database.ExecuteSqlRawAsync("""
            CREATE TABLE FailCommit (Id TEXT REFERENCES Workspaces(Id) DEFERRABLE INITIALLY DEFERRED);
            CREATE TRIGGER rejectBatch AFTER INSERT ON MutationReceipts
            BEGIN INSERT INTO FailCommit VALUES ('missing'); END;
            """, Token);
        var batch = Batch(id, 1, new Edit("index", 1, 1, "{\"classes\":[]}"), new Removal("class:a", 1));
        using var failed = await client.PostAsJsonAsync(Mutations, batch, Token);
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        var full = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        Assert.Equal(1, full.GetProperty("cursor").GetInt64());
        var rows = full.GetProperty("documents").EnumerateArray().ToArray();
        Assert.Equal(2, rows.Length);
        Assert.All(rows, row => Assert.Equal("{}", row.GetProperty("contents").GetString()));
        Assert.False(await db.MutationReceipts.AnyAsync(r => r.MutationId == batch.MutationId, Token));
        await db.Database.ExecuteSqlRawAsync("DROP TRIGGER rejectBatch;", Token);
        var retry = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, batch, Token));
        Assert.Equal(2, retry.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task DowngradeCannotExposeDeletionMarkersAsLiveDocumentsAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var client = await SyncClientAsync(id);
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, Replace(id, "class:a"), Token));
        await SyncJsonAsync(client.PostAsJsonAsync(Mutations, Batch(id, 1, new Removal("class:a", 1)), Token));
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var error = await Assert.ThrowsAsync<SqliteException>(() =>
            db.GetService<IMigrator>().MigrateAsync("20261214205224_SyncDocuments", Token));
        Assert.Contains("HasTombstones", error.Message);
        Assert.NotNull((await db.Documents.SingleAsync(Token)).DeletedUtc);
    }

    [Fact]
    public async Task TombstoneMigrationPreservesEncryptedRowsAndSingleReplacementReceiptsAsync()
    {
        var id = await CreateWorkspaceAsync();
        var cookie = await IssueAsync(id);
        using var first = Client(cookie);
        first.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(first));
        var save = Replace(id, "class:legacy", "{\"id\":\"legacy\",\"name\":\"ę\"}");
        var accepted = await SyncJsonAsync(first.PostAsJsonAsync(Mutations, save, Token));
        byte[] ciphertext;
        await using (var scope = _factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            ciphertext = (await db.Documents.SingleAsync(Token)).Ciphertext;
            // Recreate the original typed request in its v1 declaration order, independently of the new DTO.
            var v1 = new { save.WorkspaceId, save.Generation, save.MutationId, save.BaseCursor, save.Changes };
            var keys = scope.ServiceProvider.GetRequiredService<IDataProtectionProvider>();
            var protector = keys.CreateProtector("MutationReceipt.v1", id.ToString("D"), save.MutationId.ToString("D"));
            var fingerprint = protector.Protect(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(v1)));
            await db.MutationReceipts.ExecuteUpdateAsync(s => s.SetProperty(r => r.ProtectedHash, fingerprint), Token);
            await db.GetService<IMigrator>().MigrateAsync("20261214205224_SyncDocuments", Token);
        }
        await _factory.DisposeAsync();
        _factory = CreateFactory();
        using var client = Client(cookie);
        client.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(client));
        var duplicate = await SyncJsonAsync(client.PostAsJsonAsync(Mutations, save, Token));
        Assert.Equal(accepted.GetRawText(), duplicate.GetRawText());
        var full = await SyncJsonAsync(client.GetAsync(Documents(id), Token));
        Assert.Equal(save.Changes[0].Contents, full.GetProperty("documents")[0].GetProperty("contents").GetString());
        await using var upgraded = _factory.Services.CreateAsyncScope();
        var stored = upgraded.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(ciphertext, (await stored.Documents.SingleAsync(Token)).Ciphertext);
    }
}
