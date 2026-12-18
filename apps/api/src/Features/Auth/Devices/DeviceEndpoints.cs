using Klasownia.Api.Sync.Live;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Auth;

internal static class DeviceEndpoints
{
    public static void MapDeviceEndpoints(this WebApplication app)
    {
        var auth = app.MapGroup("/api/auth").RequireAuthorization();
        auth.MapGet("/csrf", (HttpContext context, IAntiforgery antiforgery) =>
            Results.Ok(new { token = antiforgery.GetAndStoreTokens(context).RequestToken })).AllowAnonymous();
        auth.MapGet("/devices", async (HttpContext context, DeviceSessions sessions, KlasowniaDbContext db,
            IDataProtectionProvider keys, CancellationToken cancellationToken) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var current = sessions.Current;
            var devices = await VisibleDevices(db, current).AsNoTracking().ToListAsync(cancellationToken);
            return devices.Select(d => new
            {
                d.Id,
                d.CreatedAt,
                IsCurrent = d.Id == current.Id,
                Name = d.ProtectedName is null ? null :
                    DeviceName.Read(DeviceName.ForSession(keys, d.WorkspaceId, d.Id), d.ProtectedName),
            });
        });
        auth.MapPost("/devices/{id:guid}/name", RenameAsync);
        auth.MapDelete("/devices/{id:guid}", RevokeAsync);
        auth.MapPost("/logout", (HttpContext context, DeviceSessions sessions, KlasowniaDbContext db,
            LiveDevices live, CancellationToken cancellationToken) =>
            RevokeAsync(sessions.Current.Id, context, sessions, db, live, cancellationToken));
    }

    // A peer may have revoked the caller since cookie validation.
    private static IQueryable<DeviceSession> VisibleDevices(KlasowniaDbContext db, DeviceSession current)
    {
        var devices = db.DeviceSessions.Where(d => d.WorkspaceId == current.WorkspaceId);
        return devices.Where(d => devices.Any(caller => caller.Id == current.Id));
    }

    private static async Task<IResult> RenameAsync(Guid id, NameInput input, DeviceSessions sessions,
        KlasowniaDbContext db, IDataProtectionProvider keys, CancellationToken cancellationToken)
    {
        if (input.Name is null || !DeviceName.TryNormalize(input.Name, out var name))
        {
            return Results.BadRequest();
        }
        var current = sessions.Current;
        if (id != current.Id && sessions.WaitingForUpload)
        {
            return Results.Conflict();
        }
        var value = name is null ? null : DeviceName.ForSession(keys, current.WorkspaceId, id).Protect(name);
        var updated = await VisibleDevices(db, current).Where(d => d.Id == id)
            .ExecuteUpdateAsync(setters => setters.SetProperty(d => d.ProtectedName, value), cancellationToken);
        return updated == 0 ? Results.NotFound() : Results.NoContent();
    }

    private sealed record NameInput(string? Name);

    private static async Task<IResult> RevokeAsync(Guid id, HttpContext context, DeviceSessions sessions,
        KlasowniaDbContext db, LiveDevices live, CancellationToken cancellationToken)
    {
        var current = sessions.Current;
        if (id != current.Id && sessions.WaitingForUpload)
        {
            return Results.Conflict();
        }
        // Serialize the last publisher check with completion, initial upload and other sign-outs.
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var removed = await VisibleDevices(db, current).Where(d => d.Id == id).ExecuteDeleteAsync(cancellationToken);
        if (removed == 0)
        {
            return Results.NotFound();
        }

        List<Guid> stranded = [];
        if (id == current.Id && !current.IsPaired)
        {
            var peers = db.DeviceSessions.Where(d => d.WorkspaceId == current.WorkspaceId);
            stranded = await peers.Where(d => d.IsPaired && !peers.Any(p => !p.IsPaired) &&
                db.Workspaces.Any(w => w.Id == d.WorkspaceId && w.Cursor == 0 && w.Generation == 0))
                .Select(d => d.Id).ToListAsync(cancellationToken);
            if (stranded.Count > 0)
            {
                await peers.Where(d => stranded.Contains(d.Id)).ExecuteDeleteAsync(cancellationToken);
            }
        }
        await transaction.CommitAsync(cancellationToken);
        foreach (var satellite in stranded)
        {
            live.Revoke(satellite);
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
