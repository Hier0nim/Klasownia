using Klasownia.Api.Classroom;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api;

internal sealed partial class KlasowniaDbContext
{
    partial void ConfigureClassroom(ModelBuilder modelBuilder)
    {
        var revisions = modelBuilder.Entity<RecordRevision>();
        revisions.HasKey(x => new { x.WorkspaceId, x.Kind, x.Owner, x.Child });
        revisions.HasIndex(x => new { x.WorkspaceId, x.Cursor });
        revisions.ComplexProperty(x => x.Audit, RowAudit.Configure);
        revisions.HasOne<Workspace>().WithMany().HasForeignKey(x => x.WorkspaceId);

        var receipts = modelBuilder.Entity<BatchReceipt>();
        receipts.HasKey(x => new { x.WorkspaceId, x.BatchId });
        receipts.HasIndex(x => new { x.WorkspaceId, x.Cursor }).IsUnique();
        receipts.HasOne<Workspace>().WithMany().HasForeignKey(x => x.WorkspaceId);
        Groups.Configure(modelBuilder);
        Games.Configure(modelBuilder);
        Cabinets.Configure(modelBuilder);
    }
}
