using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Klasownia.Api.Tests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.ClassRequests;
using static Klasownia.Api.Tests.Support.SyncRequests;

namespace Klasownia.Api.Tests.Classes;

public sealed class ClassReadTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    private sealed class BeforeClassesQuery : DbCommandInterceptor
    {
        public Func<Task>? Commit { get; set; }

        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (Commit is { } write && command.CommandText.Contains("FROM \"Classes\""))
            {
                Commit = null;
                await write();
            }
            return result;
        }
    }

    [Fact]
    public async Task ClassPinsTheHeadAndPupilsUntilTheNextPullAsync()
    {
        var workspaceId = await _app.CreateWorkspaceAsync();
        using var writer = await _app.SyncClientAsync(workspaceId);
        var deviceId = await InitializeTeachingAsync(writer, workspaceId);
        var body = ClassBody(workspaceId, deviceId, Guid.NewGuid());
        await SyncJsonAsync(PostClassAsync(writer, body));
        var create = JsonSerializer.Deserialize<JsonElement>(body);
        var rename = new
        {
            workspaceId,
            deviceId,
            generation = 0,
            baseCursor = 2,
            expectedRevision = 2,
            mutationId = Guid.NewGuid(),
            classId = create.GetProperty("classId"),
            pupilId = create.GetProperty("pupils")[0].GetProperty("pupilId"),
            name = "changed",
        };
        var interceptor = new BeforeClassesQuery();
        await using var concurrent = _app.Factory.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.ConfigureDbContext<KlasowniaDbContext>(options => options.AddInterceptors(interceptor))));
        using var reader = await _app.SyncClientAsync(workspaceId, concurrent);
        var url = TeachingQuery(workspaceId, Assert.Single(await ListAsync(reader), d => d.IsCurrent).Id);
        interceptor.Commit = () => SyncJsonAsync(writer.PostAsJsonAsync(ClassRename, rename, Token));
        var snapshot = await SyncJsonAsync(reader.GetAsync(url, Token));
        Assert.Null(interceptor.Commit);
        Assert.Equal(2, snapshot.GetProperty("cursor").GetInt64());
        Assert.Equal(ClassName, snapshot.GetProperty("pupils")[0].GetProperty("value").GetProperty("name").GetString());
        var next = await SyncJsonAsync(reader.GetAsync(url + "&after=2", Token));
        Assert.Equal(3, next.GetProperty("cursor").GetInt64());
        Assert.Equal("changed", Assert.Single(next.GetProperty("pupils").EnumerateArray()).GetProperty("value").GetProperty("name").GetString());
    }

    [Fact]
    public async Task ClassDoesNotStartASuccessResponseBeforeTheLastRowAuthenticatesAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(workspace);
        var device = await InitializeTeachingAsync(client, workspace);
        var body = ClassBody(workspace, device, Guid.NewGuid()).Replace(ClassExtra, new string('x', 128 * 1024));
        await SyncJsonAsync(PostClassAsync(client, body));
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(1, await db.Database.ExecuteSqlRawAsync(
            "UPDATE ClassPupils SET NameCipher = randomblob(40) WHERE Position = 1", Token));
        using var response = await client.GetAsync(TeachingQuery(workspace, device), HttpCompletionOption.ResponseHeadersRead, Token);
        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
    }
}
