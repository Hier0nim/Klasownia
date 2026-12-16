using Microsoft.AspNetCore.SignalR;

namespace Klasownia.Api.Sync.Live;

/// <summary>Tracks all tabs of each connected device in this API process.</summary>
internal sealed class LiveDevices
{
    private readonly Dictionary<Guid, Dictionary<string, HubCallerContext>> _connections = [];

    public void Add(Guid device, HubCallerContext connection)
    {
        lock (_connections)
        {
            if (!_connections.TryGetValue(device, out var tabs))
            {
                _connections.Add(device, tabs = []);
            }
            tabs.Add(connection.ConnectionId, connection);
        }
    }

    public void Remove(Guid device, HubCallerContext connection)
    {
        lock (_connections)
        {
            if (_connections.TryGetValue(device, out var tabs) && tabs.Remove(connection.ConnectionId) && tabs.Count == 0)
            {
                _connections.Remove(device);
            }
        }
    }

    public void Revoke(Guid device)
    {
        Dictionary<string, HubCallerContext>? tabs;
        lock (_connections)
        {
            if (!_connections.Remove(device, out tabs))
            {
                return;
            }
        }
        foreach (var tab in tabs.Values)
        {
            tab.Abort();
        }
    }
}
