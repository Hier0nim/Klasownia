using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId), nameof(SetId), nameof(RoundId), nameof(RowId))]
internal sealed class TurnParticipant : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public Guid SetId { get; init; }
    public Guid RoundId { get; init; }
    public Guid RowId { get; init; }
    public int? Position { get; set; }
    public int? ListKind { get; set; }
    public byte[]? SourceIdCipher { get; set; }
    public byte[]? NameCipher { get; set; }
    public byte[]? AttendanceCipher { get; set; }
    public byte[]? ExtensionsCipher { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
