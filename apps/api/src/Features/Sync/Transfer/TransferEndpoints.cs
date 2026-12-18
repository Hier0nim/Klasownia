using System.Globalization;
using System.Text.Json;
using Klasownia.Api.Auth;
using Klasownia.Api.Sync.Live;
using Klasownia.Api.Teaching.Transfer;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Sync.SyncRequest;

namespace Klasownia.Api.Sync.Transfer;

internal static class TransferEndpoints
{
    internal static void MapTransferEndpoints(this RouteGroupBuilder sync)
    {
        sync.MapGet("/teaching", ReadAsync).RequireRateLimiting("sync-read");
        sync.MapPost("/teaching/restore", TeachingTransferHandler(true)).RequireRateLimiting("sync-transfer");
        sync.MapPost("/teaching/initial-upload", TeachingTransferHandler(false)).RequireRateLimiting("sync-transfer");
    }

    private static bool ValidCounter(string text, out long value) =>
        long.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out value) && value <= SyncCommand.MaxCounter &&
        text == value.ToString(CultureInfo.InvariantCulture);

    private static async Task<IResult> ReadAsync(string workspaceId, string deviceId, string generation,
        string? after, KlasowniaDbContext db, DeviceSessions sessions, CancellationToken cancellationToken)
    {
        long cursor = 0;
        if (!SyncCommand.IsId(workspaceId) || !SyncCommand.IsId(deviceId) || !ValidCounter(generation, out var expected) ||
            (after is not null && !ValidCounter(after, out cursor)))
        {
            return Results.BadRequest();
        }
        await db.Database.OpenConnectionAsync(cancellationToken);
        var connection = (SqliteConnection)db.Database.GetDbConnection();
        await using var snapshot = connection.BeginTransaction(deferred: true);
        await using var transaction = await db.Database.UseTransactionAsync(snapshot, cancellationToken);
        var workspace = await CurrentAsync(db, sessions, cancellationToken);
        if (workspace is null)
        {
            return Results.Unauthorized();
        }
        if (CheckDeviceScope(workspace, Guid.Parse(workspaceId), expected, Guid.Parse(deviceId), sessions) is { } denied)
        {
            return denied;
        }
        if (after is not null && CheckCursor(workspace, cursor) is { } invalid)
        {
            return invalid;
        }
        var data = await TeachingSnapshot.ReadAsync(db, workspace, after is null ? null : cursor, verifyOnly: false, cancellationToken);
        return Results.Json(data, Save.Json);
    }

    private static Delegate TeachingTransferHandler(bool restore) => async (string deviceId,
        HttpRequest request, KlasowniaDbContext db, DeviceSessions sessions, TimeProvider clock, SyncHints hints,
        CancellationToken cancellationToken) =>
    {
        if (CheckBody(request, FullSetStream.RequestLimit) is { } invalid)
        {
            return invalid;
        }
        if (!SyncCommand.IsId(deviceId) || Guid.Parse(deviceId) != sessions.Current.Id)
        {
            return Results.Conflict(new { Code = "deviceChanged" });
        }
        try
        {
            using var body = new FullSetStream(request.Body);
            var input = await JsonSerializer.DeserializeAsync<FullSet>(body, SyncCommand.Json, cancellationToken);
            if (input is null || !input.IsValid())
            {
                return Results.BadRequest();
            }
            var hash = input.Hash(restore, sessions.Current.Id);
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
            var workspace = await CurrentAsync(db, sessions, cancellationToken);
            if (workspace is null)
            {
                return Results.Unauthorized();
            }
            if (workspace.Id != input.WorkspaceId)
            {
                return Results.Conflict(new { Code = "workspaceChanged" });
            }
            if (workspace.Cursor == 0 && sessions.Current.IsPaired)
            {
                return Results.Conflict(new { Code = "initialUploadForbidden" });
            }
            // Only a restore can replay its own acknowledgement across a generation change.
            var scope = CheckScope(workspace, input.WorkspaceId, input.Generation);
            if (!restore && scope is not null)
            {
                return scope;
            }
            if (await db.CheckReceiptAsync(workspace.Id, input.MutationId, hash, cancellationToken) is { } receipt)
            {
                return receipt.Matches ? Ack(receipt.Cursor) : Results.Conflict(new { Code = "mutationIdReused" });
            }
            if (scope is { } denied)
            {
                return denied;
            }
            if (CheckCursor(workspace, input.BaseCursor) is { } invalidCursor)
            {
                return invalidCursor;
            }
            if (!restore && (workspace.Generation != 0 || workspace.Cursor != 0))
            {
                return Results.Conflict(new { Code = "workspaceNotPristine" });
            }
            if (input.BaseCursor != workspace.Cursor)
            {
                return Results.Conflict(new { Code = "headChanged" });
            }
            if (workspace.Cursor >= SyncCommand.MaxCounter || (restore && workspace.Generation >= SyncCommand.MaxCounter))
            {
                return Results.Conflict(new { Code = "cursorExhausted" });
            }
            if (restore)
            {
                await TeachingImport.ClearAsync(db, workspace, cancellationToken);
                workspace.Generation++;
            }
            var stamp = WriteStamp.Advance(workspace, clock);
            using var keys = db.ProtectRows(workspace, firstWrite: input.BaseCursor == 0);
            db.AddReceipt(workspace, input.MutationId, hash, stamp.Utc);
            await db.SaveChangesAsync(cancellationToken);
            await new TeachingImport(db, workspace.Id, keys).InstallAsync(input.Documents, stamp, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            hints.Changed(workspace.Id, workspace.Generation, stamp.Revision);
            return Ack(stamp.Revision);

            IResult Ack(long cursor) => Results.Ok(new { input.MutationId, Generation = input.Generation + (restore ? 1 : 0), cursor });
        }
        catch (FullSet.TooLargeException error)
        {
            return TooLarge(error.Code, error.Limit);
        }
        catch (BadHttpRequestException error) when (error.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return TooLarge("requestTooLarge", FullSetStream.RequestLimit);
        }
        catch (Exception error) when (error is JsonException or FormatException or KeyNotFoundException)
        {
            return Results.BadRequest();
        }
    };
}
