using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId), nameof(Tool), nameof(LessonId), nameof(ScheduleId), nameof(RowId))]
internal sealed class GameMatch : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public LessonTool Tool { get; init; }
    public Guid LessonId { get; init; }
    public Guid ScheduleId { get; init; }
    public Guid RowId { get; init; }
    public int? Position { get; set; }
    public Guid? TeamAId { get; set; }
    public Guid? TeamBId { get; set; }
    public long? Slot { get; set; }
    public int? Court { get; set; }
    public bool? Started { get; set; }
    public bool? Done { get; set; }
    public bool? ResumeOnSession { get; set; }
    public byte[]? ScoreCipher { get; set; }
    public long? Seconds { get; set; }
    public long? Left { get; set; }
    public long? Ends { get; set; }
    public byte[]? ClockExtensionsCipher { get; set; }
    public byte[]? LineupCipher { get; set; }
    public byte[]? ExtensionsCipher { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
