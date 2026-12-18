using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId), nameof(Tool), nameof(LessonId), nameof(ScheduleId), nameof(Court))]
internal sealed class CourtChoice : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public LessonTool Tool { get; init; }
    public Guid LessonId { get; init; }
    public Guid ScheduleId { get; init; }
    public int Court { get; init; }
    public Guid? MatchId { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
