using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Klasownia.Api.Migrations;

/// <inheritdoc />
public partial class SyncDocuments : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<long>(
            name: "Cursor",
            table: "Workspaces",
            type: "INTEGER",
            nullable: false,
            defaultValue: 0L);

        migrationBuilder.AddColumn<long>(
            name: "MinimumCursor",
            table: "Workspaces",
            type: "INTEGER",
            nullable: false,
            defaultValue: 0L);

        migrationBuilder.AddColumn<long>(
            name: "Revision",
            table: "Documents",
            type: "INTEGER",
            nullable: false,
            defaultValue: 1L);

        migrationBuilder.AddColumn<int>(
            name: "Version",
            table: "Documents",
            type: "INTEGER",
            nullable: false,
            defaultValue: 1);

        migrationBuilder.Sql("""
            UPDATE Workspaces SET Cursor = 1
            WHERE EXISTS (SELECT 1 FROM Documents WHERE WorkspaceId = Workspaces.Id);
            """);

        migrationBuilder.CreateTable(
            name: "MutationReceipts",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                MutationId = table.Column<Guid>(type: "TEXT", nullable: false),
                Cursor = table.Column<long>(type: "INTEGER", nullable: false),
                CommittedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                ProtectedHash = table.Column<byte[]>(type: "BLOB", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_MutationReceipts", x => new { x.WorkspaceId, x.MutationId });
                table.ForeignKey(
                    name: "FK_MutationReceipts_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "MutationReceipts");

        migrationBuilder.DropColumn(
            name: "Cursor",
            table: "Workspaces");

        migrationBuilder.DropColumn(
            name: "MinimumCursor",
            table: "Workspaces");

        migrationBuilder.DropColumn(
            name: "Revision",
            table: "Documents");

        migrationBuilder.DropColumn(
            name: "Version",
            table: "Documents");
    }
}
