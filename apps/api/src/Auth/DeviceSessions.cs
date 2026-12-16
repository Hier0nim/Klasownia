using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Caching.Memory;

namespace Klasownia.Api.Auth;

internal sealed class DeviceSessions(KlasowniaDbContext db, IMemoryCache signIns, SyncLimits limits)
{
    /// <summary>Call under the same SQLite write lock as approval or session insertion.</summary>
    public async Task<IResult?> CheckCapacityAsync(Guid workspaceId, CancellationToken cancellationToken) =>
        await db.DeviceSessions.CountAsync(d => d.WorkspaceId == workspaceId, cancellationToken) >= limits.Devices
            ? Results.Conflict(new { Code = "deviceLimitExceeded", Limit = limits.Devices }) : null;

    /// <summary>Available only after cookie validation on an authorized request.</summary>
    public DeviceSession Current { get; private set; } = null!;

    /// <summary>
    /// Call only after verifying access to the workspace. Returns false without issuing
    /// a cookie when the workspace no longer exists or all device slots are in use.
    /// </summary>
    public async Task<bool> TrySignInAsync(HttpContext context, Guid workspaceId, CancellationToken cancellationToken)
    {
        // SQLite's immediate transaction serializes the count and insert across requests.
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        return await TrySignInAndCommitAsync(context, new DeviceSession { WorkspaceId = workspaceId },
            transaction, cancellationToken) is null;
    }

    /// <summary>Return a refusal without committing, or null after issuing and committing the session.</summary>
    public async Task<IResult?> TryBrowserSignInAsync(HttpContext context, DeviceSession device,
        IDbContextTransaction transaction, CancellationToken cancellationToken)
    {
        // The caller holds SQLite's write lock. Reserve the browser before the commit
        // releases it so two anonymous tabs cannot replace each other's session.
        var browser = BrowserAccess.BrowserKey(context);
        if (signIns.TryGetValue(browser, out _))
        {
            return Results.Conflict();
        }
        signIns.Set(browser, true, TimeSpan.FromMinutes(2));
        var committed = false;
        try
        {
            var refusal = await TrySignInAndCommitAsync(context, device, transaction, cancellationToken);
            committed = refusal is null;
            return refusal;
        }
        finally
        {
            if (!committed)
            {
                signIns.Remove(browser);
            }
        }
    }

    private async Task<IResult?> TrySignInAndCommitAsync(HttpContext context, DeviceSession session,
        IDbContextTransaction transaction, CancellationToken cancellationToken)
    {
        var workspaceId = session.WorkspaceId;
        if (!await db.Workspaces.AnyAsync(w => w.Id == workspaceId, cancellationToken))
        {
            return Results.Conflict();
        }
        if (await CheckCapacityAsync(workspaceId, cancellationToken) is { } refusal)
        {
            return refusal;
        }

        db.DeviceSessions.Add(session);
        await db.SaveChangesAsync(cancellationToken);

        var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, session.Id.ToString())],
            CookieAuthenticationDefaults.AuthenticationScheme);
        var originalCookies = context.Response.Headers.SetCookie;
        try
        {
            await context.SignInAsync(new ClaimsPrincipal(identity), new AuthenticationProperties
            {
                IsPersistent = true,
                ExpiresUtc = DateTimeOffset.MaxValue,
            });
            await transaction.CommitAsync(cancellationToken);
        }
        catch
        {
            context.Response.Headers.SetCookie = originalCookies;
            throw;
        }
        return null;
    }

    public async Task ValidateAsync(CookieValidatePrincipalContext context)
    {
        var identifier = context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier);
        if (Guid.TryParse(identifier, out var id))
        {
            var session = await db.DeviceSessions.AsNoTracking().SingleOrDefaultAsync(d =>
                d.Id == id && db.Workspaces.Any(w => w.Id == d.WorkspaceId), context.HttpContext.RequestAborted);
            if (session is not null)
            {
                Current = session;
                return;
            }
        }

        context.RejectPrincipal();
    }
}
