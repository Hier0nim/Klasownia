using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Teaching;

[PrimaryKey(nameof(WorkspaceId))]
internal sealed class TeachingLayout : ITeachingRow
{
    public Guid WorkspaceId { get; init; }
    public bool HasActivities { get; set; }
    public bool HasLockerSessions { get; set; }
    public byte[]? TeamDestinationCipher { get; set; }
    public Guid? ActiveSetId { get; set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }
}
