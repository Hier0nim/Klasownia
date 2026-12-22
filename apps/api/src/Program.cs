using System.Data.Common;
using Klasownia.Api;
using Klasownia.Api.Auth;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Http.Timeouts;
using Microsoft.EntityFrameworkCore;

// The deployment probe runs the same startup checks on a disposable restore.
var verifyRestore = args is ["--verify-restore"];
var builder = WebApplication.CreateBuilder(verifyRestore ? [] : args);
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
// Request diagnostics include query strings.
builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.None);
builder.Services.AddSingleton(SyncLimits.Read(builder.Configuration));
builder.Services.AddBrowserAccess(webOrigin);
builder.Services.AddSignalR();
builder.Services.AddSingleton<ChangeNotifications>();
builder.Services.AddHostedService(services => services.GetRequiredService<ChangeNotifications>());
if (builder.Environment.IsEnvironment("Contract"))
{
    builder.Services.AddOpenApi("classroom", options =>
    {
        options.ShouldInclude = description => description.GroupName == "classroom";
        // The JSON reader requires discriminator fields even on parameterless records.
        options.AddSchemaTransformer((schema, _, _) =>
        {
            foreach (var tag in new[] { "op", "kind" })
            {
                if (schema.Properties?.ContainsKey(tag) == true)
                {
                    (schema.Required ??= new HashSet<string>()).Add(tag);
                }
            }
            return Task.CompletedTask;
        });
    });
}
if (builder.Environment.IsEnvironment("Devenv"))
{
    builder.Services.AddSingleton<ICodeMail, DevelopmentMailbox>();
}
else
{
    builder.Services.AddHttpClient<ICodeMail, BrevoClient>(client => client.Timeout = TimeSpan.FromSeconds(10))
        .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false })
        .RemoveAllLoggers();
}

var app = builder.Build();
await using (var scope = app.Services.CreateAsyncScope())
{
    var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
    var applied = await db.Database.GetAppliedMigrationsAsync();
    if (applied.Except(db.Database.GetMigrations()).Any())
    {
        throw new InvalidOperationException("The database contains migrations unknown to this API.");
    }
    if (verifyRestore && !applied.Any())
    {
        throw new InvalidOperationException("The restore has no migration history.");
    }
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

if (verifyRestore)
{
    await app.DisposeAsync();
    return;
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
app.MapClassroom();
app.MapHub<ChangeHub>(ChangeHub.Path, options =>
{
    options.Transports = HttpTransportType.WebSockets;
    options.CloseOnAuthenticationExpiration = true;
}).RequireAuthorization();
if (app.Environment.IsEnvironment("Contract"))
{
    app.MapOpenApi();
}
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
