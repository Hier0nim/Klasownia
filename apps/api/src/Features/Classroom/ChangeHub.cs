using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api;

/// <summary>Receive-only notifications. The cookie identifies the device; SQLite selects its workspace.</summary>
internal sealed class ChangeHub(ChangeNotifications notifications, KlasowniaDbContext db) : Hub
{
    internal const string Path = "/api/changes";

    public override async Task OnConnectedAsync()
    {
        if (!Guid.TryParse(Context.UserIdentifier, out var device))
        {
            Context.Abort();
            return;
        }

        // Register before rechecking membership so a concurrent revocation cannot miss this socket.
        notifications.Register(Context, device);
        try
        {
            var workspace = await db.DeviceSessions.Where(d => d.Id == device)
                .Select(d => d.WorkspaceId).SingleOrDefaultAsync(Context.ConnectionAborted);
            if (workspace == Guid.Empty || !notifications.Activate(Context.ConnectionId, workspace))
            {
                notifications.Remove(Context.ConnectionId);
                Context.Abort();
                return;
            }
            await Clients.Caller.SendAsync("ready", Context.ConnectionAborted);
        }
        catch
        {
            notifications.Remove(Context.ConnectionId);
            throw;
        }
    }

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        notifications.Remove(Context.ConnectionId);
        return Task.CompletedTask;
    }
}
