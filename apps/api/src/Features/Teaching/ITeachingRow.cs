namespace Klasownia.Api.Teaching;

/// <summary>Operational columns shared by the typed tables, not a mapped entity hierarchy.</summary>
internal interface ITeachingRow
{
    public Guid WorkspaceId { get; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
