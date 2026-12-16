using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Klasownia.Api.Migrations;

/// <inheritdoc />
public partial class ClassRosters : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "Classes",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                Archived = table.Column<bool>(type: "INTEGER", nullable: true),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                SourceIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                MetadataCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Classes", x => new { x.WorkspaceId, x.RowId });
                table.ForeignKey(
                    name: "FK_Classes_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassPupils",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                ClassId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                SourceIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                MetadataCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassPupils", x => new { x.WorkspaceId, x.RowId });
                table.ForeignKey(
                    name: "FK_ClassPupils_Classes_WorkspaceId_ClassId",
                    columns: x => new { x.WorkspaceId, x.ClassId },
                    principalTable: "Classes",
                    principalColumns: new[] { "WorkspaceId", "RowId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_Classes_WorkspaceId_Revision",
            table: "Classes",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_ClassPupils_WorkspaceId_ClassId",
            table: "ClassPupils",
            columns: new[] { "WorkspaceId", "ClassId" });

        migrationBuilder.CreateIndex(
            name: "IX_ClassPupils_WorkspaceId_Revision",
            table: "ClassPupils",
            columns: new[] { "WorkspaceId", "Revision" });
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "ClassPupils");

        migrationBuilder.DropTable(
            name: "Classes");
    }
}
