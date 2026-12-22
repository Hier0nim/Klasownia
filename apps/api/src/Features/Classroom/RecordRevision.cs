namespace Klasownia.Api.Classroom;

/// <summary>One entry per address in the current generation. Deleted addresses stay reserved.</summary>
internal sealed class RecordRevision
{
    public Guid WorkspaceId { get; init; }
    public required string Kind { get; init; }
    public required string Owner { get; init; }
    public required string Child { get; init; }
    public Guid Version { get; set; }
    public long Cursor { get; set; }
    public bool Deleted { get; set; }
    public RowAudit Audit { get; set; }
    public int ValueBytes { get; set; }

    internal Target Target => new(Kind, Owner, Child);
}
