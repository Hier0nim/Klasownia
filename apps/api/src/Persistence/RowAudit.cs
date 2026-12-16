using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace Klasownia.Api;

/// <summary>Server times for one row. Revisions, not timestamps, decide conflicts.</summary>
internal readonly record struct RowAudit(DateTime CreatedUtc, DateTime UpdatedUtc, DateTime? DeletedUtc = null)
{
    internal static void Configure(ComplexPropertyBuilder<RowAudit> audit)
    {
        // SQLite does not retain DateTime.Kind.
        var utc = new ValueConverter<DateTime, DateTime>(value => value,
            value => DateTime.SpecifyKind(value, DateTimeKind.Utc));
        audit.Property(a => a.CreatedUtc).HasColumnName("CreatedUtc").HasConversion(utc);
        audit.Property(a => a.UpdatedUtc).HasColumnName("UpdatedUtc").HasConversion(utc);
        audit.Property(a => a.DeletedUtc).HasColumnName("DeletedUtc").HasConversion(utc);
    }
}
