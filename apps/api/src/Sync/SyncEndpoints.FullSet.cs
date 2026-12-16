using System.Text.Json;
using Klasownia.Api.Auth;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Sync;

internal static partial class SyncEndpoints
{
    // Allow escaped UTF-8 payloads plus the document envelope and keys.
    private const int FullSetRequestLimit = 6 * SyncLimits.MaxWorkspaceBytes + 16 * 1024 * 1024;

    private static Delegate FullSetHandler(bool restore) => async (HttpRequest request, KlasowniaDbContext db,
        DeviceSessions sessions, TimeProvider clock, SyncHints hints, SyncLimits limits, CancellationToken cancellationToken) =>
    {
        if (CheckBody(request, FullSetRequestLimit) is { } invalid)
        {
            return invalid;
        }
        FullSet? input;
        try
        {
            // The Stream overload keeps each token contiguous. CopyString otherwise rents another
            // buffer as large as the escaped wire payload when a token spans pipe segments.
            using var body = new FullSetStream(request.Body);
            input = await JsonSerializer.DeserializeAsync<FullSet>(body, Mutation.JsonOptions, cancellationToken);
            if (input is null || !input.IsValid())
            {
                return Results.BadRequest();
            }
        }
        catch (JsonException)
        {
            return Results.BadRequest();
        }
        catch (FullSetStream.TokenTooLargeException)
        {
            return TooLarge("tokenTooLarge", FullSetStream.TokenLimit);
        }
        catch (FullSet.TooLargeException error)
        {
            return error.IsDocument ? TooLarge("documentTooLarge", limits.DocumentBytes)
                : TooLarge("workspaceTooLarge", limits.WorkspaceBytes);
        }
        catch (BadHttpRequestException error)
        {
            return error.StatusCode == StatusCodes.Status413PayloadTooLarge
                ? TooLarge("requestTooLarge", FullSetRequestLimit) : Results.StatusCode(error.StatusCode);
        }

        var largestDocument = input.Documents.Max(d => d.Contents.Length);
        var hash = input.Hash(restore);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var workspace = await CurrentAsync(db, sessions, cancellationToken);
        if (workspace is null)
        {
            return Results.Unauthorized();
        }
        var id = workspace.Id;
        if (id != input.WorkspaceId)
        {
            return Results.Conflict(new { Code = "workspaceChanged" });
        }
        // A successful restore itself changes generation. Only replay its exact acknowledgement.
        if (await db.CheckReceiptAsync(id, input.MutationId, hash, cancellationToken) is { } receipt)
        {
            return receipt.Matches
                ? Accepted(receipt.Cursor) : Results.Conflict(new { Code = "mutationIdReused" });
        }
        if (CheckScope(workspace, input.WorkspaceId, input.Generation) is { } denied)
        {
            return denied;
        }
        if (CheckCursor(workspace, input.BaseCursor) is { } stale)
        {
            return stale;
        }
        using var documents = db.DocumentsFor(workspace);
        if (!restore && (workspace.Generation != 0 || workspace.Cursor != 0 || await documents.Rows.AnyAsync(cancellationToken)))
        {
            return Results.Conflict(new { Code = "workspaceNotPristine" });
        }
        if (workspace.Cursor != input.BaseCursor)
        {
            return Results.Conflict(new { Code = "headChanged", workspace.Generation, workspace.Cursor });
        }
        if (largestDocument > limits.DocumentBytes)
        {
            return TooLarge("documentTooLarge", limits.DocumentBytes);
        }
        if (input.Documents.TotalBytes > limits.WorkspaceBytes)
        {
            return TooLarge("workspaceTooLarge", limits.WorkspaceBytes);
        }
        if (workspace.Cursor >= Mutation.MaxCounter || (restore && workspace.Generation >= Mutation.MaxCounter))
        {
            return Results.Conflict(new { Code = "cursorExhausted" });
        }
        if (restore)
        {
            await documents.Rows.ExecuteDeleteAsync(cancellationToken);
            workspace.Generation++;
        }
        workspace.Cursor++;
        db.AddReceipt(workspace, input.MutationId, hash, clock.GetUtcNow().UtcDateTime);
        // Flush inside the same transaction so EF never tracks a whole workspace of ciphertext.
        var buffered = 0;
        var count = 0;
        foreach (var document in input.Documents)
        {
            db.Documents.Add(documents.CreateReplacement(document.Key, document.Contents));
            buffered += document.Contents.Length;
            if (buffered >= SyncLimits.MaxDocumentBytes || ++count >= 512)
            {
                await db.SaveChangesAsync(cancellationToken);
                db.ChangeTracker.Clear();
                buffered = 0;
                count = 0;
            }
        }
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        hints.Changed(workspace.Id, workspace.Generation, workspace.Cursor);
        return Accepted(workspace.Cursor);

        IResult Accepted(long cursor) => Results.Ok(new
        {
            input.MutationId,
            Generation = input.Generation + (restore ? 1 : 0),
            cursor,
        });
    };
}
