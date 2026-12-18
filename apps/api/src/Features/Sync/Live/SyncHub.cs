using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Sync.Live;

/// <summary>Server-only hints. Clients read the authoritative state over HTTP.</summary>
internal sealed class SyncHub(LiveDevices devices, KlasowniaDbContext db) : Hub
{
    public override async Task OnConnectedAsync()
    {
        var device = Guid.Parse(Context.UserIdentifier!);
        // Register first. A concurrent revocation either sees this connection or has
        // already committed its deletion by the time we read the session again.
        devices.Add(device, Context);
        try
        {
            var workspace = await db.DeviceSessions.Where(d => d.Id == device)
                .Select(d => (Guid?)d.WorkspaceId).SingleOrDefaultAsync(Context.ConnectionAborted);
            if (workspace is null)
            {
                Context.Abort();
                return;
            }
            await Groups.AddToGroupAsync(Context.ConnectionId, workspace.Value.ToString(), Context.ConnectionAborted);
        }
        catch
        {
            devices.Remove(device, Context);
            throw;
        }
    }

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        devices.Remove(Guid.Parse(Context.UserIdentifier!), Context);
        return Task.CompletedTask;
    }
}
