using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId))]
internal sealed class LessonTimer : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public bool? Interval { get; set; }
    public int? Work { get; set; }
    public int? WorkSeconds { get; set; }
    public int? Rest { get; set; }
    public int? RestSeconds { get; set; }
    public int? Rounds { get; set; }
    public int? Round { get; set; }
    public bool? RestPhase { get; set; }
    public bool? Sound { get; set; }
    public bool? Finished { get; set; }
    public long? Seconds { get; set; }
    public long? Left { get; set; }
    public long? Ends { get; set; }
    public byte[]? ClockExtensionsCipher { get; set; }
    public byte[]? ExtensionsCipher { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
