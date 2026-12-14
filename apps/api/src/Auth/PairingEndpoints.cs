using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Auth;

internal static class PairingEndpoints
{
    private const string RequestCookie = "__Host-Klasownia-Pairing";
    private static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(2);
    // Never store a key for enumerating six-digit codes alongside their hashes.
    // A restart invalidates outstanding code lookups, not existing sessions.
    private static readonly byte[] CodeKey = RandomNumberGenerator.GetBytes(32);

    public static void MapPairingEndpoints(this WebApplication app)
    {
        var pairing = app.MapGroup("/api/auth/pairing");
        pairing.MapPost("/start", StartAsync).RequireRateLimiting("auth-write");
        pairing.MapPost("/review", ReviewAsync).RequireRateLimiting("auth-write");
        pairing.MapPost("/approve", ApproveAsync).RequireRateLimiting("auth-write");
        pairing.MapPost("/complete", CompleteAsync).RequireRateLimiting("pairing-completion");
    }

    private static async Task<IResult> StartAsync(HttpContext context, KlasowniaDbContext db, TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (context.User.Identity?.IsAuthenticated == true)
        {
            return Results.Conflict();
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var now = clock.GetUtcNow();
        var previous = RequesterHash(context);
        await db.Pairings.Where(p => p.ExpiresUtc <= now.UtcDateTime || p.RequesterHash == previous)
            .ExecuteDeleteAsync(cancellationToken);
        string code;
        byte[] hash;
        do
        {
            code = RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", CultureInfo.InvariantCulture);
            hash = CodeHash(code);
        } while (await db.Pairings.AnyAsync(p => p.CodeHash == hash, cancellationToken));

        var secret = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var expiresAt = now + Lifetime;
        var request = new Pairing
        {
            CodeHash = hash,
            RequesterHash = Digest(secret),
            ExpiresUtc = expiresAt.UtcDateTime,
        };
        db.Pairings.Add(request);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        context.Response.Headers.CacheControl = "no-store";
        context.Response.Cookies.Append(RequestCookie, secret, new CookieOptions
        {
            Secure = true,
            HttpOnly = true,
            SameSite = SameSiteMode.Lax,
            Path = "/",
            MaxAge = Lifetime,
        });
        // Encode the same six digits as plain text in the QR, never a URL or the cookie.
        return Results.Ok(new { code, request.Id, expiresAt });
    }

    private static async Task<IResult> ReviewAsync(CodeInput input, HttpContext context, KlasowniaDbContext db,
        IDataProtectionProvider keys, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (input.Code is not { Length: 6 } || !input.Code.All(char.IsAsciiDigit))
        {
            return Results.BadRequest();
        }

        var hash = CodeHash(input.Code);
        var requester = RequesterHash(context);
        var now = clock.GetUtcNow().UtcDateTime;
        var request = await db.Pairings.AsNoTracking().SingleOrDefaultAsync(p => p.CodeHash == hash &&
            p.ApprovedById == null && p.ExpiresUtc > now && p.RequesterHash != requester, cancellationToken);
        if (request is null)
        {
            return Results.NotFound();
        }

        context.Response.Headers.CacheControl = "no-store";
        return Results.Ok(new
        {
            request.Id,
            expiresAt = DateTime.SpecifyKind(request.ExpiresUtc, DateTimeKind.Utc),
            createsWorkspace = context.User.Identity?.IsAuthenticated != true,
            reviewToken = ReviewProtector(context, keys).Protect(request.Id.ToString()),
        });
    }

    private static async Task<IResult> ApproveAsync(ApprovalInput input, HttpContext context, KlasowniaDbContext db,
        DeviceSessions sessions, IDataProtectionProvider keys, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (input.ReviewToken is not { Length: > 0 and <= 512 })
        {
            return Results.BadRequest();
        }

        Guid id;
        try
        {
            id = Guid.Parse(ReviewProtector(context, keys).Unprotect(input.ReviewToken));
        }
        catch (CryptographicException)
        {
            return Results.NotFound();
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var now = clock.GetUtcNow();
        var request = await db.Pairings.SingleOrDefaultAsync(p => p.Id == id && p.ApprovedById == null &&
            p.ExpiresUtc > now.UtcDateTime, cancellationToken);
        if (request is null)
        {
            return Results.NotFound();
        }

        if (context.User.Identity?.IsAuthenticated != true)
        {
            // First pairing creates an empty workspace, never a copy of the local save.
            var workspace = new Workspace(Guid.NewGuid()) { CreatedAt = now };
            db.Workspaces.Add(workspace);
            await db.SaveChangesAsync(cancellationToken);
            var teacher = new DeviceSession { WorkspaceId = workspace.Id };
            request.ApprovedById = teacher.Id;
            return await sessions.TryBrowserSignInAsync(context, teacher, transaction, cancellationToken)
                ? Results.NoContent() : Results.Conflict();
        }

        var current = sessions.Current;
        var devices = db.DeviceSessions.Where(d => d.WorkspaceId == current.WorkspaceId);
        if (!await devices.AnyAsync(d => d.Id == current.Id, cancellationToken))
        {
            return Results.Unauthorized();
        }
        if (await devices.CountAsync(cancellationToken) >= DeviceSessions.DeviceLimit)
        {
            return Results.Conflict();
        }
        request.ApprovedById = current.Id;
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.NoContent();
    }

    private static async Task<IResult> CompleteAsync(CompletionInput input, HttpContext context,
        KlasowniaDbContext db, DeviceSessions sessions, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (context.User.Identity?.IsAuthenticated == true)
        {
            return Results.Conflict();
        }
        var requester = RequesterHash(context);
        if (requester is null)
        {
            return Results.NotFound();
        }
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var now = clock.GetUtcNow().UtcDateTime;
        var request = await db.Pairings.Include(p => p.ApprovedBy).SingleOrDefaultAsync(p =>
            p.Id == input.Id && p.RequesterHash == requester && p.ExpiresUtc > now, cancellationToken);
        if (request is null)
        {
            return Results.NotFound();
        }
        if (request.ApprovedBy is null)
        {
            context.Response.Headers.RetryAfter = "5";
            return Results.Accepted();
        }
        db.Pairings.Remove(request);
        var device = new DeviceSession { WorkspaceId = request.ApprovedBy.WorkspaceId };
        if (!await sessions.TryBrowserSignInAsync(context, device, transaction, cancellationToken))
        {
            return Results.Conflict();
        }
        context.Response.Cookies.Delete(RequestCookie, new CookieOptions { Secure = true, Path = "/" });
        return Results.NoContent();
    }

    private static IDataProtector ReviewProtector(HttpContext context, IDataProtectionProvider keys)
    {
        // Bind the review to both the browser that passed CSRF and its identity at review time.
        var identity = context.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "anonymous";
        return keys.CreateProtector("PairingReview.v1", BrowserAccess.BrowserKey(context), identity);
    }

    private static byte[]? RequesterHash(HttpContext context) =>
        context.Request.Cookies[RequestCookie] is { } secret ? Digest(secret) : null;

    private static byte[] Digest(string value) => SHA256.HashData(Encoding.UTF8.GetBytes(value));
    private static byte[] CodeHash(string code) => HMACSHA256.HashData(CodeKey, Encoding.ASCII.GetBytes(code));

    private sealed record CompletionInput(Guid Id);
    private sealed record CodeInput(string? Code);
    private sealed record ApprovalInput(string? ReviewToken);
}
