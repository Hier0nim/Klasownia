using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId), nameof(Tool), nameof(LessonId))]
internal sealed class DrawState : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public LessonTool Tool { get; init; }
    public Guid LessonId { get; init; }
    public byte[]? ProgressCipher { get; set; }
    public byte[]? ExtensionsCipher { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
