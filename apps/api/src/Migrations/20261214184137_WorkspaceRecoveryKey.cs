using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Klasownia.Api.Migrations;

/// <inheritdoc />
public partial class WorkspaceRecoveryKey : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<byte[]>(
            name: "RecoveryKeyHash",
            table: "Workspaces",
            type: "BLOB",
            nullable: true);

        migrationBuilder.CreateIndex(
            name: "IX_Workspaces_RecoveryKeyHash",
            table: "Workspaces",
            column: "RecoveryKeyHash",
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex(
            name: "IX_Workspaces_RecoveryKeyHash",
            table: "Workspaces");

        migrationBuilder.DropColumn(
            name: "RecoveryKeyHash",
            table: "Workspaces");
    }
}
