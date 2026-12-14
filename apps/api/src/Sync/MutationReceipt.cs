using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Sync;

/// <summary>One committed mutation. The matching request and original cursor reconstruct its response.</summary>
[PrimaryKey(nameof(WorkspaceId), nameof(MutationId))]
internal sealed class MutationReceipt
{
    public required Guid WorkspaceId { get; init; }
    public required Guid MutationId { get; init; }
    public required long Cursor { get; init; }
    public required DateTime CommittedUtc { get; init; }
    public required byte[] ProtectedHash { get; init; }
}
