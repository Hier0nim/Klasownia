using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId), nameof(SetId), nameof(RowId))]
internal sealed class CabinetRound : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public Guid SetId { get; init; }
    public Guid RowId { get; init; }
    public long? Number { get; set; }
    public byte[]? ExtensionsCipher { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
