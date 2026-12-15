using System.Net;
using System.Net.Http.Json;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Klasownia.Api.Sync;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing.Handlers;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Xunit;

namespace Klasownia.Api.Tests;

public sealed partial class DeviceSessionTests
{
    private const string Live = Sync + "/live";
    private const string Negotiate = Live + "/negotiate?negotiateVersion=1";

    [Fact]
    public async Task OnlyNegotiationAllowsSignalRPreflightHeadersAsync()
    {
        using var client = Client();
        foreach (var path in new[] { Negotiate, Mutations })
        {
            using var request = new HttpRequestMessage(HttpMethod.Options, path);
            request.Headers.Add("Access-Control-Request-Method", "POST");
            request.Headers.Add("Access-Control-Request-Headers", "X-Requested-With,X-SignalR-User-Agent,X-CSRF-Token");
            using var response = await client.SendAsync(request, Token);
            AssertCors(response);
            var allowed = response.Headers.GetValues("Access-Control-Allow-Headers").Single();
            Assert.Contains(CsrfHeader, allowed);
            Assert.Equal(path == Negotiate, allowed.Contains("X-Requested-With"));
            Assert.Equal(path == Negotiate, allowed.Contains("X-SignalR-User-Agent"));
        }
        using var anonymous = await client.PostAsync(Negotiate, null, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        using var authenticated = Client(await IssueAsync(await CreateWorkspaceAsync()));
        using var noCsrf = await authenticated.PostAsync(Negotiate, null, Token);
        Assert.Equal(HttpStatusCode.Forbidden, noCsrf.StatusCode);
    }

    private async Task<(HttpClient Client, CookieContainer Cookies)> DeviceAsync(Guid id)
    {
        var jar = new CookieContainer();
        var client = Client(await IssueAsync(id), jar);
        client.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(client));
        return (client, jar);
    }

    private static async Task<string> NegotiateAsync(HttpClient client)
    {
        using var response = await client.PostAsync(Negotiate, null, Token);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(Token);
        var transport = Assert.Single(body.GetProperty("availableTransports").EnumerateArray());
        Assert.Equal("WebSockets", transport.GetProperty("transport").GetString());
        return body.GetProperty("connectionToken").GetString()!;
    }

    private Task<WebSocket> ConnectAsync(CookieContainer cookies, string? id, string? origin = WebOrigin)
    {
        var client = _factory.Server.CreateWebSocketClient();
        client.ConfigureRequest = request =>
        {
            request.Headers.Cookie = cookies.GetCookieHeader(Api);
            request.Headers.Origin = origin;
        };
        var query = id is null ? "" : $"?id={id}";
        return client.ConnectAsync(new Uri($"wss://{Api.Host}{Live}{query}"), Token);
    }

    [Fact]
    public async Task WebSocketRequiresExactOriginValidCookieAndNegotiationTokenAsync()
    {
        var (client, cookies) = await DeviceAsync(await CreateWorkspaceAsync());
        using var owner = client;
        var id = await NegotiateAsync(client);
        await Assert.ThrowsAsync<InvalidOperationException>(() => ConnectAsync(cookies, id, null));
        await Assert.ThrowsAsync<InvalidOperationException>(() => ConnectAsync(cookies, id, "https://other.klasownia.pl"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => ConnectAsync(new CookieContainer(), id));
        await Assert.ThrowsAsync<InvalidOperationException>(() => ConnectAsync(cookies, null));
        await Assert.ThrowsAsync<InvalidOperationException>(() => ConnectAsync(cookies, "not-a-connection-token"));
        using var valid = await ConnectAsync(cookies, id);
        AssertNotLogged(id, "not-a-connection-token");
        AssertNotLogged(client.DefaultRequestHeaders.GetValues(CsrfHeader).Single(), cookies);
    }

    // SignalR JSON records end in 0x1e. Multiple records may share a WebSocket frame.
    private sealed class Tab(WebSocket socket) : IDisposable
    {
        private readonly Queue<JsonElement> _records = new();
        public void Dispose() => socket.Dispose();

        private async Task<JsonElement> NextAsync()
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(5));
            while (_records.Count == 0)
            {
                var buffer = new byte[4096];
                var result = await socket.ReceiveAsync(buffer.AsMemory(), timeout.Token);
                if (result.MessageType == WebSocketMessageType.Close)
                {
                    return default;
                }
                Assert.True(result.EndOfMessage);
                foreach (var record in Encoding.UTF8.GetString(buffer, 0, result.Count).Split('\u001e', StringSplitOptions.RemoveEmptyEntries))
                {
                    var message = JsonSerializer.Deserialize<JsonElement>(record);
                    if (!message.TryGetProperty("type", out var type) || type.GetInt32() != 6)
                    {
                        _records.Enqueue(message);
                    }
                }
            }
            return _records.Dequeue();
        }

        public async Task StartAsync()
        {
            await socket.SendAsync("{\"protocol\":\"json\",\"version\":1}\u001e"u8.ToArray(), WebSocketMessageType.Text, true, Token);
            Assert.Empty((await NextAsync()).EnumerateObject());
        }

        public async Task BarrierAsync()
        {
            await socket.SendAsync("{\"type\":1,\"invocationId\":\"1\",\"target\":\"Changed\",\"arguments\":[]}\u001e"u8.ToArray(), WebSocketMessageType.Text, true, Token);
            var denied = await NextAsync();
            Assert.Equal(3, denied.GetProperty("type").GetInt32());
            Assert.True(denied.TryGetProperty("error", out _));
        }

        public async Task ChangedAsync(int generation, int cursor)
        {
            var message = await NextAsync();
            Assert.Equal(1, message.GetProperty("type").GetInt32());
            Assert.Equal("Changed", message.GetProperty("target").GetString());
            var hint = Assert.Single(message.GetProperty("arguments").EnumerateArray());
            Assert.Equal(2, hint.EnumerateObject().Count());
            Assert.Equal(generation, hint.GetProperty("generation").GetInt32());
            Assert.Equal(cursor, hint.GetProperty("cursor").GetInt32());
        }

        public async Task ClosedAsync()
        {
            var message = await NextAsync();
            if (message.ValueKind != JsonValueKind.Undefined)
            {
                Assert.Equal(7, message.GetProperty("type").GetInt32());
            }
        }
    }

    private async Task<Tab> OpenAsync((HttpClient Client, CookieContainer Cookies) device)
    {
        var id = await NegotiateAsync(device.Client);
        var tab = new Tab(await ConnectAsync(device.Cookies, id));
        await tab.StartAsync();
        // Dispatch starts after OnConnectedAsync, unlike the handshake response.
        await tab.BarrierAsync();
        AssertNotLogged(id);
        return tab;
    }

    [Fact]
    public async Task EachCommitHintsOnlyItsWorkspaceIncludingSenderAsync()
    {
        var id = await CreateWorkspaceAsync();
        var first = await DeviceAsync(id);
        var second = await DeviceAsync(id);
        var separate = await DeviceAsync(await CreateWorkspaceAsync());
        using var writer = first.Client;
        using var reader = second.Client;
        using var other = separate.Client;
        using var sender = await OpenAsync(first);
        using var peer = await OpenAsync(second);
        using var isolated = await OpenAsync(separate);
        var upload = TeachingData(id);
        await SyncJsonAsync(writer.PostAsJsonAsync(Upload, upload, Token));
        await sender.ChangedAsync(0, 1);
        await peer.ChangedAsync(0, 1);
        await SyncJsonAsync(writer.PostAsJsonAsync(Upload, upload, Token));
        await SyncJsonAsync(writer.PostAsJsonAsync(Mutations, Replace(id), Token), HttpStatusCode.Conflict);
        var save = Batch(id, 1, new Edit("index", 1, 1, "{}"), new Removal("timer", 1));
        await SyncJsonAsync(writer.PostAsJsonAsync(Mutations, save, Token));
        await sender.ChangedAsync(0, 2);
        await peer.ChangedAsync(0, 2);
        await SyncJsonAsync(writer.PostAsJsonAsync(Mutations, save, Token));
        var restore = TeachingData(id, 2);
        await SyncJsonAsync(writer.PostAsJsonAsync(Restore, restore, Token));
        await sender.ChangedAsync(1, 3);
        await peer.ChangedAsync(1, 3);
        await SyncJsonAsync(writer.PostAsJsonAsync(Restore, restore, Token));
        await sender.BarrierAsync();
        await peer.BarrierAsync();
        await isolated.BarrierAsync();
    }

    [Fact]
    public async Task RevokeAndLogoutCloseEveryTabAndRejectPendingConnectionsAsync()
    {
        var id = await CreateWorkspaceAsync();
        var first = await DeviceAsync(id);
        var second = await DeviceAsync(id);
        using var owner = first.Client;
        using var peer = second.Client;
        using var survivor = await OpenAsync(first);
        using var tab = await OpenAsync(second);
        using var another = await OpenAsync(second);
        var pending = await NegotiateAsync(peer);
        var device = Assert.Single(await ListAsync(peer), d => d.IsCurrent);
        using var revoked = await owner.DeleteAsync($"{Devices}/{device.Id}", Token);
        Assert.Equal(HttpStatusCode.NoContent, revoked.StatusCode);
        await tab.ClosedAsync();
        await another.ClosedAsync();
        await Assert.ThrowsAsync<InvalidOperationException>(() => ConnectAsync(second.Cookies, pending));
        using var denied = await peer.PostAsync(Negotiate, null, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        await survivor.BarrierAsync();
        using var logout = await owner.PostAsync(Logout, null, Token);
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        await survivor.ClosedAsync();
    }

    [Fact]
    public async Task RevokedBetweenCookieValidationAndRegistrationNeverJoinsAsync()
    {
        var device = await DeviceAsync(await CreateWorkspaceAsync());
        using var owner = device.Client;
        var pending = await NegotiateAsync(owner);
        var options = _factory.Services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>()
            .Get(CookieAuthenticationDefaults.AuthenticationScheme);
        var original = options.Events.OnValidatePrincipal;
        options.Events.OnValidatePrincipal = async context =>
        {
            await original(context);
            options.Events.OnValidatePrincipal = original;
            using var logout = await owner.PostAsync(Logout, null, Token);
            Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        };
        using var tab = new Tab(await ConnectAsync(device.Cookies, pending));
        await tab.StartAsync();
        await tab.ClosedAsync();
    }

    [Fact]
    public async Task FailedSqliteCommitSendsNoHintAsync()
    {
        var id = await CreateWorkspaceAsync();
        var device = await DeviceAsync(id);
        using var writer = device.Client;
        using var tab = await OpenAsync(device);
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        // Both inserts succeed. The missing parent fails only at COMMIT.
        await db.Database.ExecuteSqlRawAsync("""
            CREATE TABLE DeferredFailure (Parent TEXT REFERENCES Workspaces(Id) DEFERRABLE INITIALLY DEFERRED);
            CREATE TRIGGER rejectCommit AFTER INSERT ON MutationReceipts
            BEGIN INSERT INTO DeferredFailure VALUES ('missing'); END;
            """, Token);
        using var failed = await writer.PostAsJsonAsync(Mutations, Replace(id), Token);
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        await tab.BarrierAsync();
        Assert.False(await db.MutationReceipts.AnyAsync(Token));
    }

    private sealed class FailedTransport(ILogger<DefaultHubLifetimeManager<SyncHub>> logger,
        IServiceScopeFactory scopes) : DefaultHubLifetimeManager<SyncHub>(logger)
    {
        public TaskCompletionSource<(long Cursor, CancellationToken Timeout)> Started { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async Task SendGroupAsync(string groupName, string methodName, object?[] args,
            CancellationToken cancellationToken = default)
        {
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
            var cursor = await db.Workspaces.Select(w => w.Cursor).SingleAsync(cancellationToken);
            Started.SetResult((cursor, cancellationToken));
            await Release.Task;
            throw new IOException("synthetic-transport-secret");
        }
    }

    [Fact]
    public async Task HttpAcknowledgesCommitBeforeStalledDeliveryFailsAndRecoversMissedChangeAsync()
    {
        var id = await CreateWorkspaceAsync();
        using var reader = await SyncClientAsync(id);
        var device = await DeviceAsync(id);
        using var owner = device.Client;
        await using var factory = _factory.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.AddSingleton<HubLifetimeManager<SyncHub>, FailedTransport>()));
        using var writer = factory.CreateDefaultClient(Api, new CookieContainerHandler(device.Cookies));
        writer.DefaultRequestHeaders.Add("Origin", WebOrigin);
        writer.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(writer));
        const string contents = "{\"name\":\"synthetic-private-data\"}";
        var transport = Assert.IsType<FailedTransport>(factory.Services.GetRequiredService<HubLifetimeManager<SyncHub>>());
        var warned = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _log.Logged += message =>
        {
            if (message.Contains("A committed sync change could not be announced."))
            {
                warned.TrySetResult();
            }
        };
        try
        {
            var save = SyncJsonAsync(writer.PostAsJsonAsync(Mutations, Replace(id, contents: contents), Token));
            var delivery = await transport.Started.Task.WaitAsync(TimeSpan.FromSeconds(5), Token);
            Assert.Equal(1, delivery.Cursor);
            var accepted = await save.WaitAsync(TimeSpan.FromSeconds(5), Token);
            Assert.Equal(1, accepted.GetProperty("cursor").GetInt64());
            Assert.False(delivery.Timeout.IsCancellationRequested);
        }
        finally
        {
            transport.Release.TrySetResult();
        }
        await warned.Task.WaitAsync(TimeSpan.FromSeconds(5), Token);
        var delta = await SyncJsonAsync(reader.GetAsync(Documents(id) + "&after=0", Token));
        var row = Assert.Single(delta.GetProperty("documents").EnumerateArray());
        Assert.Equal(contents, row.GetProperty("contents").GetString());
        AssertNotLogged("synthetic-transport-secret", "synthetic-private-data");
    }
}
