using Klasownia.Api.Sync.Live;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Auth;

internal static class DeviceEndpoints
{
    public static void MapDeviceEndpoints(this WebApplication app)
    {
        var auth = app.MapGroup("/api/auth").RequireAuthorization();
        auth.MapGet("/csrf", (HttpContext context, IAntiforgery antiforgery) =>
            Results.Ok(new { token = antiforgery.GetAndStoreTokens(context).RequestToken })).AllowAnonymous();
        auth.MapGet("/devices", (HttpContext context, DeviceSessions sessions, KlasowniaDbContext db,
            CancellationToken cancellationToken) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            return db.DeviceSessions.Where(d => d.WorkspaceId == sessions.Current.WorkspaceId)
                .Select(d => new { d.Id, d.CreatedAt, IsCurrent = d.Id == sessions.Current.Id })
                .ToListAsync(cancellationToken);
        });
        auth.MapDelete("/devices/{id:guid}", RevokeAsync);
        auth.MapPost("/logout", (HttpContext context, DeviceSessions sessions, KlasowniaDbContext db,
            LiveDevices live, CancellationToken cancellationToken) =>
            RevokeAsync(sessions.Current.Id, context, sessions, db, live, cancellationToken));
    }

    private static async Task<IResult> RevokeAsync(Guid id, HttpContext context, DeviceSessions sessions,
        KlasowniaDbContext db, LiveDevices live, CancellationToken cancellationToken)
    {
        // A peer may have revoked the caller since cookie validation.
        var current = sessions.Current;
        var devices = db.DeviceSessions.Where(d => d.WorkspaceId == current.WorkspaceId);
        var removed = await devices.Where(d => d.Id == id && devices.Any(caller => caller.Id == current.Id))
            .ExecuteDeleteAsync(cancellationToken);
        if (removed == 0)
        {
            return Results.NotFound();
        }

        live.Revoke(id);
        if (id == current.Id)
        {
            await context.SignOutAsync();
            // Start the next anonymous pairing with a fresh browser binding.
            context.Response.Cookies.Delete(BrowserAccess.CsrfCookie, new CookieOptions { Secure = true, Path = "/" });
        }
        return Results.NoContent();
    }
}
