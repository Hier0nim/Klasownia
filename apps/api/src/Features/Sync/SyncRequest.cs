using Klasownia.Api.Auth;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Sync;

internal static class SyncRequest
{
    // A revocation may have committed between cookie validation and this transaction.
    internal static async Task<Workspace?> CurrentAsync(KlasowniaDbContext db, DeviceSessions sessions,
        CancellationToken cancellationToken)
    {
        var session = sessions.Current;
        return await db.Workspaces.SingleOrDefaultAsync(w => w.Id == session.WorkspaceId &&
            db.DeviceSessions.Any(s => s.Id == session.Id && s.WorkspaceId == w.Id), cancellationToken);
    }

    internal static IResult? CheckDeviceScope(Workspace workspace, Guid workspaceId, long generation,
        Guid deviceId, DeviceSessions sessions) => CheckScope(workspace, workspaceId, generation) ??
            (deviceId != sessions.Current.Id ? Results.Conflict(new { Code = "deviceChanged" }) : null);

    internal static IResult? CheckScope(Workspace workspace, Guid workspaceId, long generation)
    {
        if (workspace.Id != workspaceId)
        {
            return Results.Conflict(new { Code = "workspaceChanged" });
        }
        return workspace.Generation == generation ? null :
            Results.Conflict(new { Code = "generationChanged", workspace.Generation, workspace.Cursor });
    }

    internal static IResult? CheckCursor(Workspace workspace, long cursor)
    {
        if (cursor < workspace.MinimumCursor)
        {
            return Results.Json(new { Code = "historyExpired", workspace.Generation, workspace.MinimumCursor, workspace.Cursor },
                statusCode: StatusCodes.Status410Gone);
        }
        return cursor > workspace.Cursor ? Results.BadRequest(new { Code = "futureCursor" }) : null;
    }

    internal static IResult TooLarge(string code, int limitBytes) =>
        Results.Json(new { code, limitBytes }, statusCode: StatusCodes.Status413PayloadTooLarge);

    internal static IResult? CheckBody(HttpRequest request, int requestLimit)
    {
        if (!request.HasJsonContentType() ||
            (request.GetTypedHeaders().ContentType?.Charset.Value is { } charset &&
             !charset.Equals("utf-8", StringComparison.OrdinalIgnoreCase)))
        {
            return Results.StatusCode(StatusCodes.Status415UnsupportedMediaType);
        }
        if (request.ContentLength > requestLimit)
        {
            return TooLarge("requestTooLarge", requestLimit);
        }
        if (request.HttpContext.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
        {
            limit.MaxRequestBodySize = requestLimit;
        }
        return null;
    }
}
