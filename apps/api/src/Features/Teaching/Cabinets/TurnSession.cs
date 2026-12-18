using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId), nameof(SetId), nameof(RoundId))]
internal sealed class TurnSession : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public Guid SetId { get; init; }
    public Guid RoundId { get; init; }
    public int? Position { get; set; }
    public Guid? FirstBoxId { get; set; }
    public byte[]? RosterKeyCipher { get; set; }
    public byte[]? RosterLabelCipher { get; set; }
    public bool HasRoster { get; set; }
    public bool HasGuests { get; set; }
    public byte[]? ProgressCipher { get; set; }
    public byte[]? ExtensionsCipher { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
