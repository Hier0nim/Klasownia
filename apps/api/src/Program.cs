using System.Data.Common;
using Klasownia.Api;
using Klasownia.Api.Auth;
using Klasownia.Api.Sync;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http.Timeouts;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
var keysPath = builder.Configuration["DataProtection:KeysPath"];
if (string.IsNullOrWhiteSpace(keysPath) || !Directory.Exists(keysPath))
{
    throw new InvalidOperationException("DataProtection:KeysPath must point to an existing directory.");
}

builder.Services.AddDataProtection()
    .SetApplicationName("Klasownia")
    .PersistKeysToFileSystem(new DirectoryInfo(keysPath));

builder.Services.AddDbContext<KlasowniaDbContext>(options =>
{
    var connectionString = builder.Configuration.GetConnectionString("Klasownia");
    if (string.IsNullOrWhiteSpace(connectionString))
    {
        throw new InvalidOperationException("ConnectionStrings:Klasownia is required.");
    }

    options.UseSqlite(connectionString);
});

var webOrigin = builder.Configuration["WebOrigin"] ?? "https://klasownia.pl";
builder.Services.AddBrowserAccess(webOrigin);
builder.Services.AddHttpClient<BrevoClient>(client => client.Timeout = TimeSpan.FromSeconds(10))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false })
    .RemoveAllLoggers();

var app = builder.Build();
await using (var scope = app.Services.CreateAsyncScope())
{
    var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
    await db.Database.MigrateAsync();

    await db.Database.OpenConnectionAsync();
    await using var command = db.Database.GetDbConnection().CreateCommand();
    command.CommandText = "PRAGMA journal_mode=WAL;";
    if (await command.ExecuteScalarAsync() is not "wal")
    {
        throw new InvalidOperationException("SQLite could not enable WAL mode.");
    }

    await db.VerifyKeysAsync();
}

app.UseBrowserAccess(webOrigin);
app.UseRequestTimeouts(); // Include time queued for a transfer permit.
app.Use(async (context, next) =>
{
    await next(context);
    // The rate limiter treats cancellation while queued as a disconnect and returns without
    // a response. Propagate deadline expiry instead of sending an empty 200 to a live client.
    if (!context.Response.HasStarted)
    {
        context.Features.Get<IHttpRequestTimeoutFeature>()?.RequestTimeoutToken.ThrowIfCancellationRequested();
    }
});
app.UseRateLimiter();
app.MapPairingEndpoints();
app.MapRecoveryEndpoints();
app.MapEmailEndpoints();
app.MapDeviceEndpoints();
app.MapSyncEndpoints();
app.MapGet("/api/health", async (KlasowniaDbContext db, CancellationToken cancellationToken) =>
{
    try
    {
        await db.Workspaces.AnyAsync(cancellationToken);
        return Results.Text("Healthy");
    }
    catch (DbException)
    {
        return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
    }
}).ShortCircuit();
app.Run();

// Expose the entry point to WebApplicationFactory in the test project.
public partial class Program;
