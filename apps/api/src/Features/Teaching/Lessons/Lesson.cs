using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId), nameof(Tool), nameof(RowId))]
internal sealed class Lesson : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public LessonTool Tool { get; init; }
    public Guid RowId { get; init; }
    public int? Position { get; set; }
    public byte[]? SourceIdCipher { get; set; }
    public byte[]? NameCipher { get; set; }
    public bool? Archived { get; set; }
    public byte[]? ClassSourceCipher { get; set; }
    public byte[]? LabelCipher { get; set; }
    public byte[]? ExcludedCipher { get; set; }
    public byte[]? RosterExtensionsCipher { get; set; }
    public byte[]? ExtensionsCipher { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
