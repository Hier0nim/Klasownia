namespace Klasownia.Api.Classroom;

internal sealed class BatchReceipt
{
    // Queued edits know their preceding batch but have not seen the other device's matches.
    internal sealed record Proof(string Hash, Dictionary<string, HashSet<int>> UnseenMatches);

    public Guid WorkspaceId { get; init; }
    public Guid BatchId { get; init; }
    public Guid Generation { get; init; }
    // A reconciled game contains edits that the submitting device has never read.
    public Guid? MergedVersion { get; init; }
    public long Cursor { get; init; }
    public DateTime CommittedUtc { get; init; }
    public required byte[] ProtectedHash { get; init; }

    internal Proof ReadProof(RowProtector protector) =>
        ProtectedJson.Open<Proof>(protector.For($"receipt:{BatchId:D}"), "hash", ProtectedHash);
}
