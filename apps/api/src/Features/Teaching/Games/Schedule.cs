using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId), nameof(Tool), nameof(LessonId), nameof(RowId))]
internal sealed class Schedule : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public LessonTool Tool { get; init; }
    public Guid LessonId { get; init; }
    public Guid RowId { get; init; }
    public int? Courts { get; set; }
    public int? Duration { get; set; }
    public int? Minutes { get; set; }
    public int? Change { get; set; }
    public bool? Score { get; set; }
    public string? Stage { get; set; }
    public bool HasCourtChoices { get; set; }
    public byte[]? ExtensionsCipher { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
