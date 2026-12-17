using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Klasownia.Api.Migrations;

/// <inheritdoc />
public partial class OriginInvitations : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("DELETE FROM Pairings;");

        migrationBuilder.AlterColumn<byte[]>(
            name: "RequesterHash",
            table: "Pairings",
            type: "BLOB",
            nullable: true,
            oldClrType: typeof(byte[]),
            oldType: "BLOB");

        migrationBuilder.AddColumn<string>(
            name: "OriginBrowser",
            table: "Pairings",
            type: "TEXT",
            nullable: false,
            defaultValue: "");

        migrationBuilder.AddColumn<Guid>(
            name: "OriginSessionId",
            table: "Pairings",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<Guid>(
            name: "OriginWorkspaceId",
            table: "Pairings",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "ProtectedComparison",
            table: "Pairings",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<Guid>(
            name: "RequestId",
            table: "Pairings",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<string>(
            name: "RequesterBrowser",
            table: "Pairings",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<bool>(
            name: "IsPaired",
            table: "DeviceSessions",
            type: "INTEGER",
            nullable: false,
            defaultValue: false);

        migrationBuilder.CreateIndex(
            name: "IX_Pairings_OriginSessionId",
            table: "Pairings",
            column: "OriginSessionId");

        migrationBuilder.CreateIndex(
            name: "IX_Pairings_RequestId",
            table: "Pairings",
            column: "RequestId",
            unique: true);

        migrationBuilder.AddForeignKey(
            name: "FK_Pairings_DeviceSessions_OriginSessionId",
            table: "Pairings",
            column: "OriginSessionId",
            principalTable: "DeviceSessions",
            principalColumn: "Id",
            onDelete: ReferentialAction.Cascade);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("DELETE FROM Pairings;");

        migrationBuilder.DropForeignKey(
            name: "FK_Pairings_DeviceSessions_OriginSessionId",
            table: "Pairings");

        migrationBuilder.DropIndex(
            name: "IX_Pairings_OriginSessionId",
            table: "Pairings");

        migrationBuilder.DropIndex(
            name: "IX_Pairings_RequestId",
            table: "Pairings");

        migrationBuilder.DropColumn(
            name: "OriginBrowser",
            table: "Pairings");

        migrationBuilder.DropColumn(
            name: "OriginSessionId",
            table: "Pairings");

        migrationBuilder.DropColumn(
            name: "OriginWorkspaceId",
            table: "Pairings");

        migrationBuilder.DropColumn(
            name: "ProtectedComparison",
            table: "Pairings");

        migrationBuilder.DropColumn(
            name: "RequestId",
            table: "Pairings");

        migrationBuilder.DropColumn(
            name: "RequesterBrowser",
            table: "Pairings");

        migrationBuilder.DropColumn(
            name: "IsPaired",
            table: "DeviceSessions");

        migrationBuilder.AlterColumn<byte[]>(
            name: "RequesterHash",
            table: "Pairings",
            type: "BLOB",
            nullable: false,
            defaultValue: new byte[0],
            oldClrType: typeof(byte[]),
            oldType: "BLOB",
            oldNullable: true);
    }
}
