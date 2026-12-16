using System.ComponentModel.DataAnnotations;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classes;

[PrimaryKey(nameof(WorkspaceId), nameof(RowId))]
internal sealed class TeachingClass
{
    private TeachingClass() { }

    public Guid WorkspaceId { get; private init; }
    public Guid RowId { get; private init; }
    public int? Position { get; private set; }
    /// <summary>Null preserves an omitted legacy flag. Archive does not delete the roster.</summary>
    public bool? Archived { get; private set; }
    public byte[]? NameCipher { get; private set; }
    public byte[]? SourceIdCipher { get; private set; }
    public byte[]? MetadataCipher { get; private set; }
    [ConcurrencyCheck]
    public long Revision { get; private set; }
    public RowAudit Audit { get; private set; }

    internal static TeachingClass Create(Guid workspaceId, Guid rowId, int position, bool? archived,
        string name, string sourceId, string? metadata, RowProtector protector, WriteStamp stamp)
    {
        var cells = protector.ForClass(rowId);
        return new TeachingClass
        {
            WorkspaceId = workspaceId,
            RowId = rowId,
            Position = position,
            Archived = archived,
            NameCipher = cells.Protect("name", name),
            SourceIdCipher = cells.Protect("source-id", sourceId),
            MetadataCipher = metadata is null ? null : cells.Protect("metadata", metadata),
            Revision = stamp.Revision,
            Audit = stamp.Created,
        };
    }

    internal void Delete(WriteStamp stamp)
    {
        NameCipher = SourceIdCipher = MetadataCipher = null;
        Position = null;
        Archived = null;
        Revision = stamp.Revision;
        Audit = stamp.Deleted(Audit);
    }
}
