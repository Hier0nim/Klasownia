using System.Collections.Concurrent;
using System.Net.Mail;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Auth;

internal static class EmailEndpoints
{
    private const int AddressLimit = 3;
    private static readonly ConcurrentDictionary<(string Browser, string Email), byte> Deliveries = new();

    public static void MapEmailEndpoints(this WebApplication app)
    {
        var email = app.MapGroup("/api/auth/email");
        email.MapPost("/request", RequestAsync).RequireRateLimiting("auth-write");
        email.MapPost("/verify", VerifyAsync).RequireRateLimiting("email-verify");
    }

    private static async Task<IResult> RequestAsync(EmailInput input, HttpContext context, KlasowniaDbContext db,
        DeviceSessions sessions, ICodeMail mail, IDataProtectionProvider keys, TimeProvider clock,
        CancellationToken cancellationToken)
    {
        context.Response.Headers.CacheControl = "no-store";
        var email = input.Email?.Trim();
        if (input.Purpose is not ("sign-in" or "link") || email is not { Length: > 0 and <= 254 } ||
            !MailAddress.TryCreate(email, out var address) || address.Address != email ||
            address.User.Length > 64 || !address.Host.Contains('.') || Uri.CheckHostName(address.Host) != UriHostNameType.Dns ||
            email.Any(c => !char.IsAscii(c) || char.IsControl(c) || char.IsWhiteSpace(c)))
        {
            return Results.BadRequest();
        }
        if (sessions.WaitingForUpload)
        {
            return Results.Conflict();
        }
        var linking = input.Purpose == "link";
        if (linking != (context.User.Identity?.IsAuthenticated == true))
        {
            return linking ? Results.Unauthorized() : Results.Conflict();
        }

        // Deliver to the same canonical address we use for lookup, even on case-sensitive servers.
        email = email.ToLowerInvariant();
        var browser = BrowserAccess.BrowserKey(context);
        // Reject overlapping sends through activation without holding SQLite's write lock during delivery.
        if (!Deliveries.TryAdd((browser, email), 0))
        {
            return Results.Conflict();
        }
        try
        {
            return await DeliverAsync(email, browser, linking ? sessions.Current.Id : null, db, mail, keys, clock,
                context.Response, cancellationToken);
        }
        finally
        {
            Deliveries.TryRemove((browser, email), out _);
        }
    }

    private static async Task<IResult> DeliverAsync(string email, string browser, Guid? sessionId, KlasowniaDbContext db,
        ICodeMail mail, IDataProtectionProvider keys, TimeProvider clock, HttpResponse response,
        CancellationToken cancellationToken)
    {
        byte[] hash;
        EmailChallenge challenge;
        await using (var transaction = await db.Database.BeginTransactionAsync(cancellationToken))
        {
            var lookup = await db.EmailLookupKeys.SingleAsync(cancellationToken);
            using var hmac = lookup.Open(keys);
            hash = hmac.ComputeHash(Encoding.ASCII.GetBytes(email));
            var now = clock.GetUtcNow().UtcDateTime;
            await db.EmailChallenges.Where(c => c.ExpiresUtc <= now).ExecuteDeleteAsync(cancellationToken);
            var expiries = await db.EmailChallenges.Where(c => c.EmailHash == hash)
                .OrderBy(c => c.ExpiresUtc).Select(c => c.ExpiresUtc).Take(AddressLimit).ToListAsync(cancellationToken);
            if (expiries.Count == AddressLimit)
            {
                BrowserAccess.SetRetryAfter(response, expiries[0] - now);
                return Results.Json(new { code = "emailDeliveryLimited" }, statusCode: StatusCodes.Status429TooManyRequests);
            }
            // Reserve the delivery budget before sending mail, including failed sends.
            challenge = new EmailChallenge
            {
                EmailHash = hash,
                BrowserKey = browser,
                SessionId = sessionId,
                ExpiresUtc = now.AddMinutes(10),
            };
            db.EmailChallenges.Add(challenge);
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        var code = OneTimeCode.Generate();
        if (!await mail.SendAsync(email, code, sessionId.HasValue, cancellationToken))
        {
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }
        // A successful resend replaces earlier codes only for the same browser and purpose.
        await using var activation = await db.Database.BeginTransactionAsync(cancellationToken);
        await db.EmailChallenges.Where(c => c.EmailHash == hash && c.BrowserKey == challenge.BrowserKey &&
            c.SessionId == challenge.SessionId && c.AttemptsLeft > 0)
            .ExecuteUpdateAsync(setters => setters.SetProperty(c => c.AttemptsLeft, 0)
                .SetProperty(c => c.CodeHash, (byte[]?)null), cancellationToken);
        challenge.Activate(code);
        await db.SaveChangesAsync(cancellationToken);
        await activation.CommitAsync(cancellationToken);
        return Results.Ok(new { challenge.Id, challenge.ExpiresUtc });
    }

    private static async Task<IResult> VerifyAsync(Verification input, HttpContext context, KlasowniaDbContext db,
        DeviceSessions sessions, IDataProtectionProvider keys, TimeProvider clock, CancellationToken cancellationToken)
    {
        context.Response.Headers.CacheControl = "no-store";
        var browser = BrowserAccess.BrowserKey(context);
        var current = context.User.Identity?.IsAuthenticated == true ? sessions.Current : null;
        if ((current is not null && input.DeviceName is not null) || !DeviceName.TryNormalize(input.DeviceName, out var name))
        {
            return Results.BadRequest();
        }
        var sessionId = current?.Id;
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var now = clock.GetUtcNow().UtcDateTime;
        var challenge = await db.EmailChallenges.SingleOrDefaultAsync(c => c.Id == input.Id &&
            c.BrowserKey == browser && c.SessionId == sessionId && c.ExpiresUtc > now && c.AttemptsLeft > 0,
            cancellationToken);
        if (challenge is null)
        {
            return Results.NotFound();
        }
        var verified = challenge.TryVerify(input.Code);
        await db.SaveChangesAsync(cancellationToken);
        if (!verified)
        {
            await transaction.CommitAsync(cancellationToken);
            return Results.NotFound();
        }

        var owner = await db.Workspaces.SingleOrDefaultAsync(w => w.EmailHash == challenge.EmailHash, cancellationToken);
        if (current is not null)
        {
            var result = await LinkAsync(db, current, challenge.EmailHash, owner, cancellationToken);
            // Even a refused link consumes the verified code. Signing in requires a fresh challenge.
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return result;
        }

        // A business refusal consumes the OTP but must not leave a new workspace.
        // Exceptions still roll back the entire transaction, including verification.
        await transaction.CreateSavepointAsync("verified", cancellationToken);
        if (owner is null)
        {
            owner = new Workspace(Guid.NewGuid()) { CreatedAt = now, EmailHash = challenge.EmailHash };
            db.Workspaces.Add(owner);
            await db.SaveChangesAsync(cancellationToken);
        }
        var device = new DeviceSession { WorkspaceId = owner.Id };
        if (name is not null)
        {
            device.ProtectedName = DeviceName.ForSession(keys, device.WorkspaceId, device.Id).Protect(name);
        }
        var refusal = await sessions.TryBrowserSignInAsync(context, device, transaction, cancellationToken);
        if (refusal is null)
        {
            return Results.NoContent();
        }
        await transaction.RollbackToSavepointAsync("verified", cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return refusal;
    }

    private static async Task<IResult> LinkAsync(KlasowniaDbContext db, DeviceSession current, byte[] hash,
        Workspace? owner, CancellationToken cancellationToken)
    {
        var workspace = await db.Workspaces.SingleOrDefaultAsync(w => w.Id == current.WorkspaceId &&
            db.DeviceSessions.Any(d => d.Id == current.Id && d.WorkspaceId == w.Id), cancellationToken);
        if (workspace is null)
        {
            return Results.Unauthorized();
        }
        if (owner is not null && owner.Id != workspace.Id)
        {
            return Results.Conflict(new { error = "email_in_use", action = "sign_in_separately" });
        }
        if (owner is null && workspace.EmailHash is not null)
        {
            return Results.Conflict(new { error = "workspace_has_email" });
        }
        workspace.EmailHash = hash;
        return Results.NoContent();
    }

    private sealed record EmailInput(string? Email, string? Purpose);
    private sealed record Verification(Guid Id, string? Code, string? DeviceName);
}
