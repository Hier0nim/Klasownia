using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Klasownia.Api.Migrations;

/// <inheritdoc />
public partial class PairDevices : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "Pairings",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                CodeHash = table.Column<byte[]>(type: "BLOB", nullable: false),
                RequesterHash = table.Column<byte[]>(type: "BLOB", nullable: false),
                ExpiresUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                ApprovedById = table.Column<Guid>(type: "TEXT", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Pairings", x => x.Id);
                table.ForeignKey(
                    name: "FK_Pairings_DeviceSessions_ApprovedById",
                    column: x => x.ApprovedById,
                    principalTable: "DeviceSessions",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_Pairings_ApprovedById",
            table: "Pairings",
            column: "ApprovedById");

        migrationBuilder.CreateIndex(
            name: "IX_Pairings_CodeHash",
            table: "Pairings",
            column: "CodeHash",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Pairings_RequesterHash",
            table: "Pairings",
            column: "RequesterHash",
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "Pairings");
    }
}
