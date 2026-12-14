using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Klasownia.Api.Migrations;

/// <inheritdoc />
public partial class EmailCodes : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<byte[]>(
            name: "EmailHash",
            table: "Workspaces",
            type: "BLOB",
            nullable: true);

        migrationBuilder.CreateTable(
            name: "EmailChallenges",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                EmailHash = table.Column<byte[]>(type: "BLOB", nullable: false),
                BrowserKey = table.Column<string>(type: "TEXT", nullable: false),
                SessionId = table.Column<Guid>(type: "TEXT", nullable: true),
                ExpiresUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                CodeHash = table.Column<byte[]>(type: "BLOB", nullable: true),
                AttemptsLeft = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_EmailChallenges", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "EmailLookupKeys",
            columns: table => new
            {
                Id = table.Column<int>(type: "INTEGER", nullable: false),
                WrappedKey = table.Column<byte[]>(type: "BLOB", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_EmailLookupKeys", x => x.Id);
            });

        migrationBuilder.CreateIndex(
            name: "IX_Workspaces_EmailHash",
            table: "Workspaces",
            column: "EmailHash",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_EmailChallenges_EmailHash_ExpiresUtc",
            table: "EmailChallenges",
            columns: new[] { "EmailHash", "ExpiresUtc" });
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "EmailChallenges");

        migrationBuilder.DropTable(
            name: "EmailLookupKeys");

        migrationBuilder.DropIndex(
            name: "IX_Workspaces_EmailHash",
            table: "Workspaces");

        migrationBuilder.DropColumn(
            name: "EmailHash",
            table: "Workspaces");
    }
}
