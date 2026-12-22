using System.Text.Json;
using Klasownia.Api;
using Klasownia.Api.Classroom;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Klasownia.Api.Tests.Classroom.Games;

/// <summary>Isolated migrated SQLite file with workspace keys for direct Games tests.</summary>
internal sealed class GamesTestHost : IAsyncDisposable
{
    private readonly DirectoryInfo _directory = Directory.CreateTempSubdirectory();
    private readonly EphemeralDataProtectionProvider _provider = new();
    private bool _migrated;
    private static CancellationToken Token => TestContext.Current.CancellationToken;

    private string ConnectionString => new SqliteConnectionStringBuilder
    {
        DataSource = Path.Combine(_directory.FullName, "test.db"),
        Pooling = false,
    }.ToString();

    internal KlasowniaDbContext Open() => new(
        new DbContextOptionsBuilder<KlasowniaDbContext>().UseSqlite(ConnectionString).Options,
        _provider);

    internal async Task InitializeAsync()
    {
        if (_migrated)
        {
            return;
        }
        await using var db = Open();
        await db.Database.MigrateAsync(Token);
        _migrated = true;
    }

    internal async Task<Guid> CreateWorkspaceAsync()
    {
        await InitializeAsync();
        var id = Guid.NewGuid();
        await using var db = Open();
        var workspace = new Workspace(id) { Cursor = 1, CreatedAt = DateTimeOffset.UtcNow };
        using var protector = db.ProtectRows(workspace, firstWrite: true);
        db.Workspaces.Add(workspace);
        await db.SaveChangesAsync(Token);
        return id;
    }

    internal async Task ApplyAsync(Guid workspaceId, Edit edit)
    {
        await using var db = Open();
        var workspace = await db.Workspaces.SingleAsync(item => item.Id == workspaceId, Token);
        using var protector = db.ProtectRows(workspace);
        await new Klasownia.Api.Classroom.Games(db, protector).ApplyAsync(edit, Token);
        await db.SaveChangesAsync(Token);
    }

    internal async Task<Dictionary<Target, object>> ReadAsync(Guid workspaceId,
        IReadOnlySet<Target> targets, bool expectNoTracking = false)
    {
        await using var db = Open();
        var workspace = await db.Workspaces.SingleAsync(item => item.Id == workspaceId, Token);
        db.ChangeTracker.Clear();
        using var protector = db.ProtectRows(workspace);
        var values = await new Klasownia.Api.Classroom.Games(db, protector).ReadAsync(workspaceId, targets, Token);
        if (expectNoTracking)
        {
            Assert.Empty(db.ChangeTracker.Entries());
        }
        return values;
    }

    internal async Task ClearAsync(Guid workspaceId)
    {
        await using var db = Open();
        var workspace = await db.Workspaces.SingleAsync(item => item.Id == workspaceId, Token);
        using var protector = db.ProtectRows(workspace);
        await new Klasownia.Api.Classroom.Games(db, protector).ClearAsync(workspaceId, Token);
        await db.SaveChangesAsync(Token);
    }

    internal static Edit MakeEdit(Guid workspaceId, Guid batchId, IEnumerable<Mutation> mutations,
        IReadOnlySet<Target>? guarded = null, bool replacing = false)
    {
        var changes = mutations.ToDictionary(mutation => mutation.Target);
        return new Edit(workspaceId, batchId, replacing,
            guarded ?? changes.Keys.ToHashSet(), changes);
    }

    internal static Mutation Put(Target target, string expected, JsonElement value) =>
        new(target, expected, value);

    internal static Mutation Remove(Target target, string expected) =>
        new(target, expected, null);

    internal static JsonElement Json(string text)
    {
        using var document = JsonDocument.Parse(text);
        return document.RootElement.Clone();
    }

    public ValueTask DisposeAsync()
    {
        _directory.Delete(recursive: true);
        return ValueTask.CompletedTask;
    }
}
