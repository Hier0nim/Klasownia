using System.Text.Json;
using Klasownia.Api.Auth;
using Klasownia.Api.Sync.Live;
using Microsoft.AspNetCore.Http.Extensions;
using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Sync.SyncRequest;

namespace Klasownia.Api.Sync;

internal static class CommandExecutor
{
    private const int RequestLimit = 30 * 1024 * 1024 + 4096;

    /// <summary>Bind the retry digest to the operation, authenticated device and original request bytes.
    /// A new command commits its changes and receipt together before notifying clients.</summary>
    internal static Delegate Handler<T>(string operation, Func<ReadOnlyMemory<byte>, T?> parse,
        Func<T, KlasowniaDbContext, Workspace, TimeProvider, CancellationToken, Task<WriteStamp>> apply)
        where T : SyncCommand => async (HttpRequest request, KlasowniaDbContext db, DeviceSessions sessions, TimeProvider clock,
            SyncHints hints, CancellationToken cancellationToken) =>
    {
        if (CheckBody(request, RequestLimit) is { } invalid)
        {
            return invalid;
        }
        T? input;
        byte[] digest;
        try
        {
            using var body = new MemoryStream();
            await StreamCopyOperation.CopyToAsync(request.Body, body, RequestLimit + 1, cancellationToken);
            if (body.Length > RequestLimit)
            {
                return TooLarge("requestTooLarge", RequestLimit);
            }
            var bytes = body.GetBuffer().AsMemory(0, (int)body.Length);
            input = parse(bytes);
            if (input is null)
            {
                return Results.BadRequest();
            }
            digest = SyncCommand.Digest(operation, sessions.Current.Id, bytes.Span);
        }
        catch (Exception error) when (error is JsonException or FormatException or InvalidOperationException)
        {
            return Results.BadRequest();
        }
        catch (BadHttpRequestException error) when (error.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return TooLarge("requestTooLarge", RequestLimit);
        }
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var workspace = await CurrentAsync(db, sessions, cancellationToken);
        if (workspace is null)
        {
            return Results.Unauthorized();
        }
        if (CheckDeviceScope(workspace, input.WorkspaceId, input.Generation, input.DeviceId, sessions) is { } denied)
        {
            return denied;
        }
        if (await db.CheckReceiptAsync(workspace.Id, input.MutationId, digest, cancellationToken) is { } receipt)
        {
            return receipt.Matches ? Ack(receipt.Cursor) : Results.Conflict(new { Code = "mutationIdReused" });
        }
        if (CheckCursor(workspace, input.BaseCursor) is { } stale)
        {
            return stale;
        }
        if (workspace.Cursor >= SyncCommand.MaxCounter)
        {
            return Results.Conflict(new { Code = "cursorExhausted" });
        }
        if (!await db.TeachingLayouts.AnyAsync(l => l.WorkspaceId == workspace.Id, cancellationToken))
        {
            return Results.Conflict(new { Code = "workspaceNotInitialized" });
        }
        WriteStamp stamp;
        try
        {
            stamp = await apply(input, db, workspace, clock, cancellationToken);
        }
        catch (RevisionConflict)
        {
            return Results.Conflict(new { Code = "revisionConflict" });
        }
        catch (JsonException)
        {
            return Results.BadRequest();
        }
        db.AddReceipt(workspace, input.MutationId, digest, stamp.Utc);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        hints.Changed(workspace.Id, workspace.Generation, stamp.Revision);
        return Ack(stamp.Revision);

        IResult Ack(long cursor) => Results.Ok(new { input.MutationId, input.Generation, cursor });
    };
}
