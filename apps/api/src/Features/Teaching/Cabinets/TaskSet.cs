using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId), nameof(RowId))]
internal sealed class TaskSet : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public Guid RowId { get; init; }
    public int? Position { get; set; }
    public byte[]? SourceIdCipher { get; set; }
    public byte[]? NameCipher { get; set; }
    public int? Color { get; set; }
    public bool? Demo { get; set; }
    public byte[]? ExtensionsCipher { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
