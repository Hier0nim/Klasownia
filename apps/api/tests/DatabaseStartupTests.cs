using System.Net;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Xunit;

namespace Klasownia.Api.Tests;

public sealed class DatabaseStartupTests : IDisposable
{
    private readonly DirectoryInfo _directory = Directory.CreateTempSubdirectory();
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
        await using var factory = new ApiFactory(ConnectionString);

        var error = Assert.Throws<SqliteException>(() => factory.CreateClient());

        Assert.Contains("already exists", error.Message);
        Assert.Equal("keep", Execute("SELECT Legacy FROM Workspaces;"));
        Assert.Equal(0L, Execute("SELECT COUNT(*) FROM __EFMigrationsHistory;"));
    }

    [Fact]
    public async Task MissingConfigurationStopsStartupAsync()
    {
        await using var factory = new ApiFactory("");
        var error = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains("ConnectionStrings:Klasownia", error.Message);
    }

    [Fact]
    public async Task UnsupportedWalStopsStartupAsync()
    {
        await using var factory = new ApiFactory("Data Source=:memory:;Pooling=False");
        var error = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains("WAL", error.Message);
    }

    [Fact]
    public async Task HealthReturnsUnavailableWithoutDatabaseDetailsAsync()
    {
        await using var factory = new ApiFactory(ConnectionString);
        using var client = factory.CreateClient();
        Execute("DROP TABLE Workspaces;");

        var token = TestContext.Current.CancellationToken;
        using var response = await client.GetAsync("/api/health", token);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Empty(await response.Content.ReadAsStringAsync(token));
    }

    private async Task StartAndCheckHealthAsync()
    {
        await using var factory = new ApiFactory(ConnectionString);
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

    private sealed class ApiFactory(string connectionString) : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder) =>
            builder.UseSetting("ConnectionStrings:Klasownia", connectionString);
    }
}
