using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Auth;

internal static class RecoveryEndpoints
{
    private const string ContentType = "application/octet-stream";
    private const string Prefix = "KLASOWNIA-1:";
    private const int SecretDigits = 64;

    public static void MapRecoveryEndpoints(this WebApplication app)
    {
        var recovery = app.MapGroup("/api/auth/recovery").RequireRateLimiting("auth-write");
        recovery.MapPost("/generate", GenerateAsync).RequireAuthorization();
        recovery.MapPost("/use", UseAsync);
    }

    private static async Task<IResult> GenerateAsync(HttpContext context, DeviceSessions sessions,
        KlasowniaDbContext db, CancellationToken cancellationToken)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (sessions.WaitingForUpload)
        {
            return Results.Conflict();
        }
        var file = Encoding.ASCII.GetBytes(Prefix + RandomNumberGenerator.GetHexString(SecretDigits));
        var hash = SHA256.HashData(file);
        var current = sessions.Current;
        // Recheck the issuing session in the same statement that invalidates the old key.
        var updated = await db.Workspaces.Where(w => w.Id == current.WorkspaceId &&
            db.DeviceSessions.Any(d => d.WorkspaceId == w.Id && d.Id == current.Id))
            .ExecuteUpdateAsync(setters => setters.SetProperty(w => w.RecoveryKeyHash, hash), cancellationToken);
        return updated == 1 ? Results.File(file, ContentType, "klasownia.key") : Results.Unauthorized();
    }

    private static async Task<IResult> UseAsync(HttpContext context, DeviceSessions sessions,
        KlasowniaDbContext db, CancellationToken cancellationToken)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (context.User.Identity?.IsAuthenticated == true)
        {
            return Results.Conflict();
        }
        var request = context.Request;
        if (!string.Equals(request.ContentType, ContentType, StringComparison.OrdinalIgnoreCase))
        {
            return Results.StatusCode(StatusCodes.Status415UnsupportedMediaType);
        }

        // Read one extra byte to reject trailing data even without Content-Length.
        var length = Prefix.Length + SecretDigits;
        if (request.ContentLength > length)
        {
            return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        }
        var file = new byte[length + 1];
        var read = await request.Body.ReadAtLeastAsync(file, file.Length, throwOnEndOfStream: false, cancellationToken);
        if (read > length)
        {
            return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        }
        if (read != length || !file.AsSpan().StartsWith(Encoding.ASCII.GetBytes(Prefix)) ||
            file.AsSpan(Prefix.Length, SecretDigits).ContainsAnyExcept("0123456789ABCDEF"u8))
        {
            return Results.BadRequest();
        }

        var hash = SHA256.HashData(file.AsSpan(0, length));
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var workspace = await db.Workspaces.SingleOrDefaultAsync(w => w.RecoveryKeyHash == hash, cancellationToken);
        if (workspace is null)
        {
            return Results.NotFound();
        }

        workspace.RecoveryKeyHash = null;
        var device = new DeviceSession { WorkspaceId = workspace.Id };
        return await sessions.TryBrowserSignInAsync(context, device, transaction, cancellationToken)
            ?? Results.NoContent();
    }
}
