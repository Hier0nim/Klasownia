using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Auth;

internal static class PairingEndpoints
{
    private const string RequestCookie = "__Host-Klasownia-Pairing";
    // Browser keys are SHA-256 hex strings, so an empty key marks a reverse-QR request with no invitation yet.
    private const string UnattachedOrigin = "";
    private static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan CompletionGrace = TimeSpan.FromSeconds(15);
    // Never store a key for enumerating six-digit codes alongside their hashes.
    private static readonly byte[] CodeKey = RandomNumberGenerator.GetBytes(32);

    public static void MapPairingEndpoints(this WebApplication app)
    {
        var pairing = app.MapGroup("/api/auth/pairing");
        pairing.AddEndpointFilter(async (context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return await next(context);
        });
        pairing.MapPost("/start", StartAsync).RequireRateLimiting("auth-write");
        pairing.MapPost("/join", JoinAsync).RequireRateLimiting("auth-write");
        pairing.MapPost("/qr", QrAsync).RequireRateLimiting("auth-write");
        pairing.MapPost("/scan", ScanAsync).RequireRateLimiting("auth-write");
        pairing.MapPost("/pending", PendingAsync).RequireRateLimiting("pairing-poll");
        pairing.MapPost("/approve", ApproveAsync).RequireRateLimiting("auth-write");
        pairing.MapPost("/cancel", CancelAsync).RequireRateLimiting("auth-write");
        pairing.MapPost("/complete", CompleteAsync).RequireRateLimiting("pairing-poll");
    }

    private static async Task<IResult> StartAsync(HttpContext context, KlasowniaDbContext db, DeviceSessions sessions,
        TimeProvider clock, CancellationToken cancellationToken)
    {
        if (sessions.WaitingForUpload)
        {
            return Results.Conflict();
        }
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var current = sessions.Current;
        if (current is not null && !await db.DeviceSessions.AnyAsync(d => d.Id == current.Id &&
            d.WorkspaceId == current.WorkspaceId, cancellationToken))
        {
            return Results.Unauthorized();
        }
        var now = clock.GetUtcNow();
        await db.Pairings.Where(p => p.ExpiresUtc <= now.UtcDateTime).ExecuteDeleteAsync(cancellationToken);
        string code;
        byte[] hash;
        do
        {
            code = OneTimeCode.Generate();
            hash = CodeHash(code);
        } while (await db.Pairings.AnyAsync(p => p.CodeHash == hash, cancellationToken));

        var expiresAt = now + Lifetime;
        var invitation = new Pairing
        {
            CodeHash = hash,
            OriginBrowser = BrowserAccess.BrowserKey(context),
            OriginSessionId = current?.Id,
            OriginWorkspaceId = current?.WorkspaceId,
            ExpiresUtc = expiresAt.UtcDateTime,
        };
        db.Pairings.Add(invitation);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.Ok(new { invitationId = invitation.Id, code, expiresAt, createsWorkspace = current is null });
    }

    private static async Task<IResult> JoinAsync(JoinInput input, HttpContext context, KlasowniaDbContext db,
        IDataProtectionProvider keys, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (context.User.Identity?.IsAuthenticated == true)
        {
            return Results.Conflict();
        }
        if ((input.Code is null) == (input.InvitationId is null) || input.InvitationId == Guid.Empty ||
            input.Code is { } code && (code.Length != 6 || !code.All(char.IsAsciiDigit)) ||
            !DeviceName.TryNormalize(input.DeviceName, out var name))
        {
            return Results.BadRequest();
        }
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var now = clock.GetUtcNow();
        var browser = BrowserAccess.BrowserKey(context);
        var available = db.Pairings.Where(p => p.RequestId == null && p.ExpiresUtc > now.UtcDateTime &&
            p.OriginBrowser != browser);
        var invitation = input.Code is null
            ? await available.SingleOrDefaultAsync(p => p.Id == input.InvitationId, cancellationToken)
            : await available.SingleOrDefaultAsync(p => p.CodeHash == CodeHash(input.Code), cancellationToken);
        if (invitation is null)
        {
            return Results.NotFound();
        }

        // A new join replaces this browser's previous request, never another browser's claim.
        await db.Pairings.Where(p => p.RequesterBrowser == browser).ExecuteDeleteAsync(cancellationToken);
        var secret = RandomNumberGenerator.GetHexString(64);
        var requestId = Guid.NewGuid();
        var comparisonCode = OneTimeCode.Generate();
        invitation.RequestId = requestId;
        invitation.RequesterBrowser = browser;
        invitation.RequesterHash = Digest(secret);
        invitation.ProtectedComparison = Comparison(keys, requestId).Protect(comparisonCode);
        invitation.ProtectedName = name is null ? null : DeviceName.ForPairing(keys, requestId).Protect(name);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        var expiresAt = DateTime.SpecifyKind(invitation.ExpiresUtc, DateTimeKind.Utc);
        AppendRequestCookie(context, secret, expiresAt, now);
        return Results.Ok(new { requestId, comparisonCode, expiresAt });
    }

    private static async Task<IResult> QrAsync(QrInput input, HttpContext context, KlasowniaDbContext db,
        IDataProtectionProvider keys, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (context.User.Identity?.IsAuthenticated == true)
        {
            return Results.Conflict();
        }
        if (!DeviceName.TryNormalize(input.DeviceName, out var name))
        {
            return Results.BadRequest();
        }
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var now = clock.GetUtcNow();
        await db.Pairings.Where(p => p.ExpiresUtc <= now.UtcDateTime).ExecuteDeleteAsync(cancellationToken);
        var browser = BrowserAccess.BrowserKey(context);
        // A new request replaces this browser's previous request, including an unscanned QR code.
        await db.Pairings.Where(p => p.RequesterBrowser == browser).ExecuteDeleteAsync(cancellationToken);
        byte[] hash;
        do
        {
            hash = RandomNumberGenerator.GetBytes(32);
        } while (await db.Pairings.AnyAsync(p => p.CodeHash == hash, cancellationToken));
        var requestId = Guid.NewGuid();
        var secret = RandomNumberGenerator.GetHexString(64);
        var comparisonCode = OneTimeCode.Generate();
        var expiresAt = now + Lifetime;
        var request = new Pairing
        {
            CodeHash = hash,
            OriginBrowser = UnattachedOrigin,
            ExpiresUtc = expiresAt.UtcDateTime,
            RequestId = requestId,
            RequesterBrowser = browser,
            RequesterHash = Digest(secret),
            ProtectedComparison = Comparison(keys, requestId).Protect(comparisonCode),
            ProtectedName = name is null ? null : DeviceName.ForPairing(keys, requestId).Protect(name),
        };
        db.Pairings.Add(request);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        AppendRequestCookie(context, secret, expiresAt.UtcDateTime, now);
        // Only the public request ID belongs in the QR URL fragment.
        return Results.Ok(new { requestId, comparisonCode, expiresAt });
    }

    private static async Task<IResult> ScanAsync(ScanInput input, HttpContext context, KlasowniaDbContext db,
        DeviceSessions sessions, IDataProtectionProvider keys, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (input.InvitationId == Guid.Empty || input.RequestId == Guid.Empty)
        {
            return Results.BadRequest();
        }
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var now = clock.GetUtcNow().UtcDateTime;
        var browser = BrowserAccess.BrowserKey(context);
        var invitation = await Owned(db, context, sessions, clock)
            .SingleOrDefaultAsync(p => p.Id == input.InvitationId && p.RequestId == null, cancellationToken);
        if (invitation is null)
        {
            return Results.NotFound();
        }
        var request = await db.Pairings.AsNoTracking().SingleOrDefaultAsync(p =>
            p.RequestId == input.RequestId && p.OriginBrowser == UnattachedOrigin &&
            p.ExpiresUtc > now && p.ApprovedById == null &&
            p.RequesterBrowser != null && p.RequesterBrowser != browser &&
            p.RequesterHash != null && p.ProtectedComparison != null, cancellationToken);
        if (request is null)
        {
            return Results.NotFound();
        }
        var requestId = request.RequestId!.Value;
        var removed = await db.Pairings.Where(p => p.Id == request.Id && p.RequestId == requestId &&
            p.OriginBrowser == UnattachedOrigin && p.ExpiresUtc > now).ExecuteDeleteAsync(cancellationToken);
        if (removed != 1)
        {
            return Results.NotFound();
        }
        invitation.RequestId = requestId;
        invitation.RequesterBrowser = request.RequesterBrowser;
        invitation.RequesterHash = request.RequesterHash;
        invitation.ProtectedComparison = request.ProtectedComparison;
        invitation.ProtectedName = request.ProtectedName;
        if (request.ExpiresUtc < invitation.ExpiresUtc)
        {
            invitation.ExpiresUtc = request.ExpiresUtc;
        }
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.Ok(new
        {
            requestId,
            comparisonCode = Comparison(keys, requestId).Unprotect(invitation.ProtectedComparison!),
            deviceName = ReadName(keys, invitation, requestId),
            expiresAt = DateTime.SpecifyKind(invitation.ExpiresUtc, DateTimeKind.Utc),
        });
    }

    private static void AppendRequestCookie(HttpContext context, string secret, DateTime expiresAtUtc,
        DateTimeOffset now) =>
        context.Response.Cookies.Append(RequestCookie, secret, new CookieOptions
        {
            Secure = true,
            HttpOnly = true,
            SameSite = SameSiteMode.Lax,
            Path = "/",
            MaxAge = TimeSpan.FromSeconds(Math.Ceiling((expiresAtUtc + CompletionGrace - now).TotalSeconds)),
        });

    private static async Task<IResult> PendingAsync(InvitationInput input, HttpContext context, KlasowniaDbContext db,
        DeviceSessions sessions, IDataProtectionProvider keys, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (input.InvitationId == Guid.Empty)
        {
            return Results.BadRequest();
        }
        var invitation = await Owned(db, context, sessions, clock).AsNoTracking()
            .SingleOrDefaultAsync(p => p.Id == input.InvitationId, cancellationToken);
        if (invitation is null)
        {
            return Results.NotFound();
        }
        if (invitation.RequestId is not { } requestId)
        {
            return Waiting(context);
        }
        return Results.Ok(new
        {
            requestId,
            comparisonCode = Comparison(keys, requestId).Unprotect(invitation.ProtectedComparison!),
            deviceName = ReadName(keys, invitation, requestId),
            expiresAt = DateTime.SpecifyKind(invitation.ExpiresUtc, DateTimeKind.Utc),
        });
    }

    private static async Task<IResult> ApproveAsync(ApprovalInput input, HttpContext context, KlasowniaDbContext db,
        DeviceSessions sessions, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (input.InvitationId == Guid.Empty || input.RequestId == Guid.Empty)
        {
            return Results.BadRequest();
        }
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var request = await Owned(db, context, sessions, clock).SingleOrDefaultAsync(p =>
            p.Id == input.InvitationId && p.RequestId == input.RequestId, cancellationToken);
        if (request is null)
        {
            return Results.NotFound();
        }
        // Only a timely approval extends the stored deadline. The client still displays the original expiry.
        request.ExpiresUtc += CompletionGrace;
        if (sessions.Current is not { } current)
        {
            // First pairing creates an empty workspace, never a copy of the local save.
            var workspace = new Workspace(Guid.NewGuid()) { CreatedAt = clock.GetUtcNow() };
            db.Workspaces.Add(workspace);
            await db.SaveChangesAsync(cancellationToken);
            var teacher = new DeviceSession { WorkspaceId = workspace.Id };
            request.ApprovedById = teacher.Id;
            return await sessions.TryBrowserSignInAsync(context, teacher, transaction, cancellationToken)
                ?? Results.NoContent();
        }
        if (await sessions.CheckCapacityAsync(current.WorkspaceId, cancellationToken) is { } refusal)
        {
            return refusal;
        }
        request.ApprovedById = current.Id;
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.NoContent();
    }

    private static async Task<IResult> CancelAsync(CancelInput input, HttpContext context, KlasowniaDbContext db,
        DeviceSessions sessions, TimeProvider clock, CancellationToken cancellationToken)
    {
        if ((input.InvitationId is null) == (input.RequestId is null) ||
            input.InvitationId == Guid.Empty || input.RequestId == Guid.Empty)
        {
            return Results.BadRequest();
        }
        var pending = input.InvitationId is { } id
            ? Owned(db, context, sessions, clock, includeApproved: true).Where(p => p.Id == id)
            : Requested(db, context, clock, input.RequestId!.Value);
        // Completion consumes this row under SQLite's write lock. Cancellation never touches a session.
        return await pending.ExecuteDeleteAsync(cancellationToken) == 1 ? Results.NoContent() : Results.NotFound();
    }

    private static async Task<IResult> CompleteAsync(CompletionInput input, HttpContext context,
        KlasowniaDbContext db, DeviceSessions sessions, IDataProtectionProvider keys, TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (input.RequestId == Guid.Empty)
        {
            return Results.BadRequest();
        }
        if (context.User.Identity?.IsAuthenticated == true)
        {
            return Results.Conflict();
        }
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var request = await Requested(db, context, clock, input.RequestId).Include(p => p.ApprovedBy)
            .SingleOrDefaultAsync(cancellationToken);
        if (request is null)
        {
            return Results.NotFound();
        }
        if (request.ApprovedBy is null)
        {
            return Waiting(context, request.OriginBrowser != UnattachedOrigin);
        }
        db.Pairings.Remove(request);
        var device = new DeviceSession { WorkspaceId = request.ApprovedBy.WorkspaceId, IsPaired = true };
        if (ReadName(keys, request, input.RequestId) is { } name)
        {
            device.ProtectedName = DeviceName.ForSession(keys, device.WorkspaceId, device.Id).Protect(name);
        }
        if (await sessions.TryBrowserSignInAsync(context, device, transaction, cancellationToken) is { } refusal)
        {
            return refusal;
        }
        context.Response.Cookies.Delete(RequestCookie, new CookieOptions { Secure = true, Path = "/" });
        return Results.NoContent();
    }

    private static IQueryable<Pairing> Owned(KlasowniaDbContext db, HttpContext context, DeviceSessions sessions,
        TimeProvider clock, bool includeApproved = false)
    {
        var browser = BrowserAccess.BrowserKey(context);
        var session = sessions.Current?.Id;
        var workspace = sessions.Current?.WorkspaceId;
        var now = clock.GetUtcNow().UtcDateTime;
        // An anonymous origin gets its first session at approval. Only that session can then cancel.
        return db.Pairings.Where(p => p.OriginBrowser == browser && p.ExpiresUtc > now &&
            (session == null || db.DeviceSessions.Any(d => d.Id == session && d.WorkspaceId == workspace)) &&
            (p.ApprovedById == null
                ? p.OriginSessionId == session && p.OriginWorkspaceId == workspace
                : includeApproved && p.ApprovedById == session));
    }

    private static IQueryable<Pairing> Requested(KlasowniaDbContext db, HttpContext context, TimeProvider clock, Guid id)
    {
        if (context.User.Identity?.IsAuthenticated == true || context.Request.Cookies[RequestCookie] is not { } secret)
        {
            return db.Pairings.Where(p => false);
        }
        var browser = BrowserAccess.BrowserKey(context);
        var hash = Digest(secret);
        var now = clock.GetUtcNow().UtcDateTime;
        return db.Pairings.Where(p => p.RequestId == id && p.RequesterBrowser == browser &&
            p.RequesterHash == hash && p.ExpiresUtc > now);
    }

    private static IResult Waiting(HttpContext context, bool readyToCompare = false)
    {
        context.Response.Headers.RetryAfter = "5";
        return Results.Json(new { readyToCompare }, statusCode: StatusCodes.Status202Accepted);
    }

    private static string? ReadName(IDataProtectionProvider keys, Pairing request, Guid requestId) =>
        request.ProtectedName is null ? null : DeviceName.Read(DeviceName.ForPairing(keys, requestId), request.ProtectedName);

    private static IDataProtector Comparison(IDataProtectionProvider keys, Guid id) =>
        keys.CreateProtector("Pairing.Comparison.v1", id.ToString("D"));

    private static byte[] Digest(string value) => SHA256.HashData(Encoding.UTF8.GetBytes(value));
    private static byte[] CodeHash(string code) => HMACSHA256.HashData(CodeKey, Encoding.ASCII.GetBytes(code));

    private sealed record JoinInput(string? Code, Guid? InvitationId, string? DeviceName);
    private sealed record QrInput(string? DeviceName);
    private sealed record ScanInput(Guid InvitationId, Guid RequestId);
    private sealed record InvitationInput(Guid InvitationId);
    private sealed record ApprovalInput(Guid InvitationId, Guid RequestId);
    private sealed record CancelInput(Guid? InvitationId, Guid? RequestId);
    private sealed record CompletionInput(Guid RequestId);
}
