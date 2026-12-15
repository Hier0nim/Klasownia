using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Klasownia.Api.Migrations;

/// <inheritdoc />
public partial class DocumentTombstones : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<DateTime>(
            name: "DeletedUtc",
            table: "Documents",
            type: "TEXT",
            nullable: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // An older API would try to decrypt markers as live documents. Refuse a lossy downgrade.
        migrationBuilder.Sql("""
            CREATE TEMP TABLE DowngradeGuard (HasTombstones INTEGER CHECK (HasTombstones = 0));
            INSERT INTO DowngradeGuard SELECT EXISTS (SELECT 1 FROM Documents WHERE DeletedUtc IS NOT NULL);
            DROP TABLE DowngradeGuard;
            """);
        migrationBuilder.DropColumn(
            name: "DeletedUtc",
            table: "Documents");
    }
}
