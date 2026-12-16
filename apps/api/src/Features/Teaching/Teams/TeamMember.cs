using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId), nameof(Tool), nameof(LessonId), nameof(TeamId), nameof(RowId))]
internal sealed class TeamMember : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public LessonTool Tool { get; init; }
    public Guid LessonId { get; init; }
    public Guid TeamId { get; init; }
    public Guid RowId { get; init; }
    public int? Position { get; set; }
    public byte[]? SourceIdCipher { get; set; }
    public byte[]? NameCipher { get; set; }
    public byte[]? AttendanceCipher { get; set; }
    public byte[]? ExtensionsCipher { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
