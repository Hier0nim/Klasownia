namespace Klasownia.Api.Classroom;

internal sealed class BatchReceipt
{
    public Guid WorkspaceId { get; init; }
    public Guid BatchId { get; init; }
    public Guid Generation { get; init; }
    // A reconciled game contains edits that the submitting device has never read.
    public Guid? MergedVersion { get; init; }
    public long Cursor { get; init; }
    public DateTime CommittedUtc { get; init; }
    public required byte[] ProtectedHash { get; init; }
}
