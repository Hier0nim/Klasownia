using Klasownia.Api.Auth;
using Klasownia.Api.Classes;
using Klasownia.Api.Sync.Transfer;
using Klasownia.Api.Teaching;

namespace Klasownia.Api.Sync;

internal static class SyncEndpoints
{
    internal static void MapSyncEndpoints(this WebApplication app)
    {
        var sync = app.MapGroup("/api/sync").RequireAuthorization();
        sync.WithRequestTimeout("sync");
        sync.AddEndpointFilter(async (context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return await next(context);
        });
        sync.MapGet("/", HeadAsync);
        sync.MapTeachingEndpoints();
        sync.MapTransferEndpoints();
        sync.MapClassEndpoints();
    }

    private static async Task<IResult> HeadAsync(KlasowniaDbContext db, DeviceSessions sessions,
        CancellationToken cancellationToken)
    {
        var workspace = await SyncRequest.CurrentAsync(db, sessions, cancellationToken);
        return workspace is null ? Results.Unauthorized() : Results.Ok(new
        {
            WorkspaceId = workspace.Id,
            workspace.Generation,
            workspace.Cursor,
            workspace.MinimumCursor,
            EmailLinked = workspace.EmailHash is not null,
            CanInitialUpload = workspace.Cursor == 0 && workspace.Generation == 0 && !sessions.Current.IsPaired,
        });
    }
}
