using Klasownia.Api.Teaching;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classes;

[PrimaryKey(nameof(WorkspaceId), nameof(RowId))]
internal sealed class ClassPupil : ITeachingRow
{
    private ClassPupil() { }

    public Guid WorkspaceId { get; private init; }
    public Guid RowId { get; private init; }
    public Guid ClassId { get; private init; }
    public int? Position { get; private set; }
    public byte[]? NameCipher { get; private set; }
    public byte[]? SourceIdCipher { get; private set; }
    /// <summary>Optional flags and extension fields, never the class roster.</summary>
    public byte[]? MetadataCipher { get; private set; }
    public long Revision { get; set; }
    public RowAudit Audit { get; set; }

    internal static ClassPupil Create(TeachingClass parent, Guid rowId, int position, string name,
        string sourceId, string? metadata, RowProtector protector, WriteStamp stamp)
    {
        var cells = protector.ForPupil(parent.RowId, rowId);
        return new ClassPupil
        {
            WorkspaceId = parent.WorkspaceId,
            ClassId = parent.RowId,
            RowId = rowId,
            Position = position,
            NameCipher = cells.Protect("name", name),
            SourceIdCipher = cells.Protect("source-id", sourceId),
            MetadataCipher = metadata is null ? null : cells.Protect("metadata", metadata),
            Revision = stamp.Revision,
            Audit = stamp.Created,
        };
    }

    internal void Rename(string name, RowProtector protector, WriteStamp stamp)
    {
        var cells = protector.ForPupil(ClassId, RowId);
        _ = cells.Read("name", NameCipher!);
        NameCipher = cells.Protect("name", name);
        Revision = stamp.Revision;
        Audit = stamp.Updated(Audit);
    }

    internal void Delete(WriteStamp stamp)
    {
        NameCipher = SourceIdCipher = MetadataCipher = null;
        Position = null;
        Revision = stamp.Revision;
        Audit = stamp.Deleted(Audit);
    }
}
