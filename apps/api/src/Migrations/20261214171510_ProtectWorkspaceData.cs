using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Klasownia.Api.Migrations;

/// <inheritdoc />
public partial class ProtectWorkspaceData : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<byte[]>(
            name: "WrappedKey",
            table: "Workspaces",
            type: "BLOB",
            nullable: true);

        migrationBuilder.CreateTable(
            name: "Documents",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Key = table.Column<string>(type: "TEXT", nullable: false),
                Nonce = table.Column<byte[]>(type: "BLOB", nullable: false),
                Tag = table.Column<byte[]>(type: "BLOB", nullable: false),
                Ciphertext = table.Column<byte[]>(type: "BLOB", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Documents", x => new { x.WorkspaceId, x.Key });
                table.ForeignKey(
                    name: "FK_Documents_Workspaces_WorkspaceId",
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
            name: "Documents");

        migrationBuilder.DropColumn(
            name: "WrappedKey",
            table: "Workspaces");
    }
}
