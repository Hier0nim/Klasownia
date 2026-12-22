using System.Collections.Concurrent;
using System.Threading.Channels;
using Microsoft.AspNetCore.SignalR;

namespace Klasownia.Api;

/// <summary>Best-effort hints for this API instance. HTTP pulls repair dropped notifications.</summary>
internal sealed class ChangeNotifications(IHubContext<ChangeHub> hub, ILogger<ChangeNotifications> logger)
    : BackgroundService
{
    private sealed record Listener(HubCallerContext Context, Guid Device, Guid Workspace);

    private readonly ConcurrentDictionary<string, Listener> _listeners = new();
    private readonly Channel<(Guid Workspace, Guid Writer)> _changes =
        Channel.CreateBounded<(Guid, Guid)>(new BoundedChannelOptions(256)
        {
            SingleReader = true,
            FullMode = BoundedChannelFullMode.DropOldest,
        });

    internal void Register(HubCallerContext context, Guid device) =>
        _listeners[context.ConnectionId] = new(context, device, Guid.Empty);

    internal bool Activate(string id, Guid workspace) =>
        _listeners.TryGetValue(id, out var listener) &&
        _listeners.TryUpdate(id, listener with { Workspace = workspace }, listener);

    internal void Remove(string id) => _listeners.TryRemove(id, out _);

    internal void Revoke(Guid device)
    {
        foreach (var (id, listener) in _listeners)
        {
            if (listener.Device == device && _listeners.TryRemove(id, out var removed))
            {
                removed.Context.Abort();
            }
        }
    }

    // Never wait for a socket while holding a save permit.
    internal void Committed(Guid workspace, Guid writer) => _changes.Writer.TryWrite((workspace, writer));

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (await _changes.Reader.WaitToReadAsync(stoppingToken))
        {
            var recipients = new HashSet<string>();
            while (_changes.Reader.TryRead(out var change))
            {
                foreach (var (id, listener) in _listeners)
                {
                    if (listener.Workspace == change.Workspace && listener.Device != change.Writer)
                    {
                        recipients.Add(id);
                    }
                }
            }
            if (recipients.Count == 0)
            {
                continue;
            }
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                timeout.CancelAfter(TimeSpan.FromSeconds(2));
                await hub.Clients.Clients([.. recipients]).SendAsync("changed", timeout.Token);
            }
            catch (Exception error) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning(error, "Could not deliver classroom change notifications.");
            }
        }
    }
}
