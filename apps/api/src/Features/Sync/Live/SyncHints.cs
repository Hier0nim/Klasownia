using Microsoft.AspNetCore.SignalR;

namespace Klasownia.Api.Sync.Live;

internal sealed class SyncHints(IHubContext<SyncHub> hub, ILogger<SyncHints> logger)
{
    /// <summary>Send once after commit, independently of the HTTP client's lifetime.</summary>
    public void Changed(Guid workspaceId, long generation, long cursor)
    {
        // Start the send immediately, but don't retain request state in its
        // continuation or hold the HTTP save permit while a client drains.
        using (ExecutionContext.SuppressFlow())
        {
            _ = SendAsync(workspaceId, generation, cursor);
        }
    }

    private async Task SendAsync(Guid workspaceId, long generation, long cursor)
    {
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(1));
            await hub.Clients.Group(workspaceId.ToString())
                .SendAsync("Changed", new { generation, cursor }, timeout.Token)
                .WaitAsync(timeout.Token);
        }
        catch (Exception)
        {
            logger.LogWarning("A committed sync change could not be announced.");
        }
    }
}
