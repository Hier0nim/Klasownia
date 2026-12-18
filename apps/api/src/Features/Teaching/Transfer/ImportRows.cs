using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Transfer;

/// <summary>Stage new rows for a transfer or a create command. All rows share the caller's write stamp.</summary>
internal sealed record ImportRows(KlasowniaDbContext Db, Guid WorkspaceId, RowProtector Keys, WriteStamp Stamp)
{
    internal T Add<T>(T row) where T : class, ITeachingRow
    {
        row.Audit = Stamp.Created;
        row.Revision = Stamp.Revision;
        Db.Add(row);
        return row;
    }

    internal static (byte[] Source, byte[] Name, byte[] Attendance, byte[]? Extra) StudentCells(
        Student item, RowProtector.Cells cells, bool ambiguous = false)
    {
        Check(item);
        return (cells.Protect("source-id", item.Id), cells.Protect("name", item.Name),
            cells.Seal("attendance", new Attendance(item.Temporary, item.Absent, ambiguous)), cells.Extras(item));
    }
}
