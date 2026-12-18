using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId), nameof(Tool), nameof(LessonId))]
internal sealed class Division : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public LessonTool Tool { get; init; }
    public Guid LessonId { get; init; }
    public bool? BySize { get; set; }
    public int? Count { get; set; }
    public int? Size { get; set; }
    public byte[]? ExtensionsCipher { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
