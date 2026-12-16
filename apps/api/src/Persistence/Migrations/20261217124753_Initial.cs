using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Klasownia.Api.Migrations;

/// <inheritdoc />
public partial class Initial : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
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

        migrationBuilder.CreateTable(
            name: "Workspaces",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                Generation = table.Column<long>(type: "INTEGER", nullable: false),
                Cursor = table.Column<long>(type: "INTEGER", nullable: false),
                MinimumCursor = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false),
                EmailHash = table.Column<byte[]>(type: "BLOB", nullable: true),
                RecoveryKeyHash = table.Column<byte[]>(type: "BLOB", nullable: true),
                WrappedKey = table.Column<byte[]>(type: "BLOB", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Workspaces", x => x.Id);
            });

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
            name: "DeviceSessions",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                CreatedAt = table.Column<DateTimeOffset>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_DeviceSessions", x => x.Id);
                table.ForeignKey(
                    name: "FK_DeviceSessions_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Lessons",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<int>(type: "INTEGER", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                SourceIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Archived = table.Column<bool>(type: "INTEGER", nullable: true),
                ClassSourceCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                LabelCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExcludedCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                RosterExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Lessons", x => new { x.WorkspaceId, x.Tool, x.RowId });
                table.ForeignKey(
                    name: "FK_Lessons_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "LessonTimers",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Interval = table.Column<bool>(type: "INTEGER", nullable: true),
                Work = table.Column<int>(type: "INTEGER", nullable: true),
                WorkSeconds = table.Column<int>(type: "INTEGER", nullable: true),
                Rest = table.Column<int>(type: "INTEGER", nullable: true),
                RestSeconds = table.Column<int>(type: "INTEGER", nullable: true),
                Rounds = table.Column<int>(type: "INTEGER", nullable: true),
                Round = table.Column<int>(type: "INTEGER", nullable: true),
                RestPhase = table.Column<bool>(type: "INTEGER", nullable: true),
                Sound = table.Column<bool>(type: "INTEGER", nullable: true),
                Finished = table.Column<bool>(type: "INTEGER", nullable: true),
                Seconds = table.Column<long>(type: "INTEGER", nullable: true),
                Left = table.Column<long>(type: "INTEGER", nullable: true),
                Ends = table.Column<long>(type: "INTEGER", nullable: true),
                ClockExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_LessonTimers", x => x.WorkspaceId);
                table.ForeignKey(
                    name: "FK_LessonTimers_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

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

        migrationBuilder.CreateTable(
            name: "TaskSets",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                SourceIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Color = table.Column<int>(type: "INTEGER", nullable: true),
                Demo = table.Column<bool>(type: "INTEGER", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_TaskSets", x => new { x.WorkspaceId, x.RowId });
                table.ForeignKey(
                    name: "FK_TaskSets_Workspaces_WorkspaceId",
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

        migrationBuilder.CreateTable(
            name: "Divisions",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<int>(type: "INTEGER", nullable: false),
                LessonId = table.Column<Guid>(type: "TEXT", nullable: false),
                BySize = table.Column<bool>(type: "INTEGER", nullable: true),
                Count = table.Column<int>(type: "INTEGER", nullable: true),
                Size = table.Column<int>(type: "INTEGER", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Divisions", x => new { x.WorkspaceId, x.Tool, x.LessonId });
                table.ForeignKey(
                    name: "FK_Divisions_Lessons_WorkspaceId_Tool_LessonId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId },
                    principalTable: "Lessons",
                    principalColumns: new[] { "WorkspaceId", "Tool", "RowId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "DrawStates",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<int>(type: "INTEGER", nullable: false),
                LessonId = table.Column<Guid>(type: "TEXT", nullable: false),
                ProgressCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_DrawStates", x => new { x.WorkspaceId, x.Tool, x.LessonId });
                table.ForeignKey(
                    name: "FK_DrawStates_Lessons_WorkspaceId_Tool_LessonId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId },
                    principalTable: "Lessons",
                    principalColumns: new[] { "WorkspaceId", "Tool", "RowId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "LessonParticipants",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<int>(type: "INTEGER", nullable: false),
                LessonId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                SourceIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                AttendanceCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_LessonParticipants", x => new { x.WorkspaceId, x.Tool, x.LessonId, x.RowId });
                table.ForeignKey(
                    name: "FK_LessonParticipants_Lessons_WorkspaceId_Tool_LessonId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId },
                    principalTable: "Lessons",
                    principalColumns: new[] { "WorkspaceId", "Tool", "RowId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Schedules",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<int>(type: "INTEGER", nullable: false),
                LessonId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Courts = table.Column<int>(type: "INTEGER", nullable: true),
                Duration = table.Column<int>(type: "INTEGER", nullable: true),
                Minutes = table.Column<int>(type: "INTEGER", nullable: true),
                Change = table.Column<int>(type: "INTEGER", nullable: true),
                Score = table.Column<bool>(type: "INTEGER", nullable: true),
                Stage = table.Column<string>(type: "TEXT", nullable: true),
                HasCourtChoices = table.Column<bool>(type: "INTEGER", nullable: false),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Schedules", x => new { x.WorkspaceId, x.Tool, x.LessonId, x.RowId });
                table.ForeignKey(
                    name: "FK_Schedules_Lessons_WorkspaceId_Tool_LessonId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId },
                    principalTable: "Lessons",
                    principalColumns: new[] { "WorkspaceId", "Tool", "RowId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "TeamPins",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<int>(type: "INTEGER", nullable: false),
                LessonId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                SourceIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_TeamPins", x => new { x.WorkspaceId, x.Tool, x.LessonId, x.RowId });
                table.ForeignKey(
                    name: "FK_TeamPins_Lessons_WorkspaceId_Tool_LessonId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId },
                    principalTable: "Lessons",
                    principalColumns: new[] { "WorkspaceId", "Tool", "RowId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Teams",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<int>(type: "INTEGER", nullable: false),
                LessonId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Color = table.Column<long>(type: "INTEGER", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Teams", x => new { x.WorkspaceId, x.Tool, x.LessonId, x.RowId });
                table.ForeignKey(
                    name: "FK_Teams_Lessons_WorkspaceId_Tool_LessonId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId },
                    principalTable: "Lessons",
                    principalColumns: new[] { "WorkspaceId", "Tool", "RowId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ToolSelections",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<int>(type: "INTEGER", nullable: false),
                LessonId = table.Column<Guid>(type: "TEXT", nullable: true),
                HasLibrary = table.Column<bool>(type: "INTEGER", nullable: false),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ToolSelections", x => new { x.WorkspaceId, x.Tool });
                table.ForeignKey(
                    name: "FK_ToolSelections_Lessons_WorkspaceId_Tool_LessonId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId },
                    principalTable: "Lessons",
                    principalColumns: new[] { "WorkspaceId", "Tool", "RowId" });
                table.ForeignKey(
                    name: "FK_ToolSelections_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "CabinetRounds",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                SetId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Number = table.Column<long>(type: "INTEGER", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CabinetRounds", x => new { x.WorkspaceId, x.SetId, x.RowId });
                table.ForeignKey(
                    name: "FK_CabinetRounds_TaskSets_WorkspaceId_SetId",
                    columns: x => new { x.WorkspaceId, x.SetId },
                    principalTable: "TaskSets",
                    principalColumns: new[] { "WorkspaceId", "RowId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "CabinetTasks",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                SetId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                SourceIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                TitleCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                UrlCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CabinetTasks", x => new { x.WorkspaceId, x.SetId, x.RowId });
                table.ForeignKey(
                    name: "FK_CabinetTasks_TaskSets_WorkspaceId_SetId",
                    columns: x => new { x.WorkspaceId, x.SetId },
                    principalTable: "TaskSets",
                    principalColumns: new[] { "WorkspaceId", "RowId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "TeachingLayouts",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                HasActivities = table.Column<bool>(type: "INTEGER", nullable: false),
                HasLockerSessions = table.Column<bool>(type: "INTEGER", nullable: false),
                TeamDestinationCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ActiveSetId = table.Column<Guid>(type: "TEXT", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_TeachingLayouts", x => x.WorkspaceId);
                table.ForeignKey(
                    name: "FK_TeachingLayouts_TaskSets_WorkspaceId_ActiveSetId",
                    columns: x => new { x.WorkspaceId, x.ActiveSetId },
                    principalTable: "TaskSets",
                    principalColumns: new[] { "WorkspaceId", "RowId" });
                table.ForeignKey(
                    name: "FK_TeachingLayouts_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GameMatches",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<int>(type: "INTEGER", nullable: false),
                LessonId = table.Column<Guid>(type: "TEXT", nullable: false),
                ScheduleId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                TeamAId = table.Column<Guid>(type: "TEXT", nullable: true),
                TeamBId = table.Column<Guid>(type: "TEXT", nullable: true),
                Slot = table.Column<long>(type: "INTEGER", nullable: true),
                Court = table.Column<int>(type: "INTEGER", nullable: true),
                Started = table.Column<bool>(type: "INTEGER", nullable: true),
                Done = table.Column<bool>(type: "INTEGER", nullable: true),
                ResumeOnSession = table.Column<bool>(type: "INTEGER", nullable: true),
                ScoreCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Seconds = table.Column<long>(type: "INTEGER", nullable: true),
                Left = table.Column<long>(type: "INTEGER", nullable: true),
                Ends = table.Column<long>(type: "INTEGER", nullable: true),
                ClockExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                LineupCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GameMatches", x => new { x.WorkspaceId, x.Tool, x.LessonId, x.ScheduleId, x.RowId });
                table.ForeignKey(
                    name: "FK_GameMatches_Schedules_WorkspaceId_Tool_LessonId_ScheduleId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId, x.ScheduleId },
                    principalTable: "Schedules",
                    principalColumns: new[] { "WorkspaceId", "Tool", "LessonId", "RowId" },
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_GameMatches_Teams_WorkspaceId_Tool_LessonId_TeamAId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId, x.TeamAId },
                    principalTable: "Teams",
                    principalColumns: new[] { "WorkspaceId", "Tool", "LessonId", "RowId" });
                table.ForeignKey(
                    name: "FK_GameMatches_Teams_WorkspaceId_Tool_LessonId_TeamBId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId, x.TeamBId },
                    principalTable: "Teams",
                    principalColumns: new[] { "WorkspaceId", "Tool", "LessonId", "RowId" });
            });

        migrationBuilder.CreateTable(
            name: "TeamMembers",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<int>(type: "INTEGER", nullable: false),
                LessonId = table.Column<Guid>(type: "TEXT", nullable: false),
                TeamId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                SourceIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                AttendanceCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_TeamMembers", x => new { x.WorkspaceId, x.Tool, x.LessonId, x.TeamId, x.RowId });
                table.ForeignKey(
                    name: "FK_TeamMembers_Teams_WorkspaceId_Tool_LessonId_TeamId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId, x.TeamId },
                    principalTable: "Teams",
                    principalColumns: new[] { "WorkspaceId", "Tool", "LessonId", "RowId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "CabinetBoxes",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                SetId = table.Column<Guid>(type: "TEXT", nullable: false),
                RoundId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                TaskId = table.Column<Guid>(type: "TEXT", nullable: true),
                SourceIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                OpenedCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CabinetBoxes", x => new { x.WorkspaceId, x.SetId, x.RoundId, x.RowId });
                table.ForeignKey(
                    name: "FK_CabinetBoxes_CabinetRounds_WorkspaceId_SetId_RoundId",
                    columns: x => new { x.WorkspaceId, x.SetId, x.RoundId },
                    principalTable: "CabinetRounds",
                    principalColumns: new[] { "WorkspaceId", "SetId", "RowId" },
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_CabinetBoxes_CabinetTasks_WorkspaceId_SetId_TaskId",
                    columns: x => new { x.WorkspaceId, x.SetId, x.TaskId },
                    principalTable: "CabinetTasks",
                    principalColumns: new[] { "WorkspaceId", "SetId", "RowId" });
            });

        migrationBuilder.CreateTable(
            name: "CourtChoices",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<int>(type: "INTEGER", nullable: false),
                LessonId = table.Column<Guid>(type: "TEXT", nullable: false),
                ScheduleId = table.Column<Guid>(type: "TEXT", nullable: false),
                Court = table.Column<int>(type: "INTEGER", nullable: false),
                MatchId = table.Column<Guid>(type: "TEXT", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_CourtChoices", x => new { x.WorkspaceId, x.Tool, x.LessonId, x.ScheduleId, x.Court });
                table.ForeignKey(
                    name: "FK_CourtChoices_GameMatches_WorkspaceId_Tool_LessonId_ScheduleId_MatchId",
                    columns: x => new { x.WorkspaceId, x.Tool, x.LessonId, x.ScheduleId, x.MatchId },
                    principalTable: "GameMatches",
                    principalColumns: new[] { "WorkspaceId", "Tool", "LessonId", "ScheduleId", "RowId" });
            });

        migrationBuilder.CreateTable(
            name: "TurnSessions",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                SetId = table.Column<Guid>(type: "TEXT", nullable: false),
                RoundId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                FirstBoxId = table.Column<Guid>(type: "TEXT", nullable: true),
                RosterKeyCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                RosterLabelCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                HasRoster = table.Column<bool>(type: "INTEGER", nullable: false),
                HasGuests = table.Column<bool>(type: "INTEGER", nullable: false),
                ProgressCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_TurnSessions", x => new { x.WorkspaceId, x.SetId, x.RoundId });
                table.ForeignKey(
                    name: "FK_TurnSessions_CabinetBoxes_WorkspaceId_SetId_RoundId_FirstBoxId",
                    columns: x => new { x.WorkspaceId, x.SetId, x.RoundId, x.FirstBoxId },
                    principalTable: "CabinetBoxes",
                    principalColumns: new[] { "WorkspaceId", "SetId", "RoundId", "RowId" });
                table.ForeignKey(
                    name: "FK_TurnSessions_CabinetRounds_WorkspaceId_SetId_RoundId",
                    columns: x => new { x.WorkspaceId, x.SetId, x.RoundId },
                    principalTable: "CabinetRounds",
                    principalColumns: new[] { "WorkspaceId", "SetId", "RowId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "TurnParticipants",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                SetId = table.Column<Guid>(type: "TEXT", nullable: false),
                RoundId = table.Column<Guid>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: true),
                ListKind = table.Column<int>(type: "INTEGER", nullable: true),
                SourceIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                AttendanceCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<long>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_TurnParticipants", x => new { x.WorkspaceId, x.SetId, x.RoundId, x.RowId });
                table.ForeignKey(
                    name: "FK_TurnParticipants_TurnSessions_WorkspaceId_SetId_RoundId",
                    columns: x => new { x.WorkspaceId, x.SetId, x.RoundId },
                    principalTable: "TurnSessions",
                    principalColumns: new[] { "WorkspaceId", "SetId", "RoundId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_CabinetBoxes_WorkspaceId_Revision",
            table: "CabinetBoxes",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_CabinetBoxes_WorkspaceId_SetId_RoundId_TaskId",
            table: "CabinetBoxes",
            columns: new[] { "WorkspaceId", "SetId", "RoundId", "TaskId" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_CabinetBoxes_WorkspaceId_SetId_TaskId",
            table: "CabinetBoxes",
            columns: new[] { "WorkspaceId", "SetId", "TaskId" });

        migrationBuilder.CreateIndex(
            name: "IX_CabinetRounds_WorkspaceId_Revision",
            table: "CabinetRounds",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_CabinetRounds_WorkspaceId_SetId",
            table: "CabinetRounds",
            columns: new[] { "WorkspaceId", "SetId" },
            unique: true,
            filter: "DeletedUtc IS NULL");

        migrationBuilder.CreateIndex(
            name: "IX_CabinetTasks_WorkspaceId_Revision",
            table: "CabinetTasks",
            columns: new[] { "WorkspaceId", "Revision" });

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

        migrationBuilder.CreateIndex(
            name: "IX_CourtChoices_WorkspaceId_Revision",
            table: "CourtChoices",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_CourtChoices_WorkspaceId_Tool_LessonId_ScheduleId_MatchId",
            table: "CourtChoices",
            columns: new[] { "WorkspaceId", "Tool", "LessonId", "ScheduleId", "MatchId" });

        migrationBuilder.CreateIndex(
            name: "IX_DeviceSessions_WorkspaceId",
            table: "DeviceSessions",
            column: "WorkspaceId");

        migrationBuilder.CreateIndex(
            name: "IX_Divisions_WorkspaceId_Revision",
            table: "Divisions",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_DrawStates_WorkspaceId_Revision",
            table: "DrawStates",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_EmailChallenges_EmailHash_ExpiresUtc",
            table: "EmailChallenges",
            columns: new[] { "EmailHash", "ExpiresUtc" });

        migrationBuilder.CreateIndex(
            name: "IX_GameMatches_WorkspaceId_Revision",
            table: "GameMatches",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_GameMatches_WorkspaceId_Tool_LessonId_ScheduleId_Court",
            table: "GameMatches",
            columns: new[] { "WorkspaceId", "Tool", "LessonId", "ScheduleId", "Court" },
            unique: true,
            filter: "Started = 1 AND Done = 0 AND DeletedUtc IS NULL");

        migrationBuilder.CreateIndex(
            name: "IX_GameMatches_WorkspaceId_Tool_LessonId_TeamAId",
            table: "GameMatches",
            columns: new[] { "WorkspaceId", "Tool", "LessonId", "TeamAId" });

        migrationBuilder.CreateIndex(
            name: "IX_GameMatches_WorkspaceId_Tool_LessonId_TeamBId",
            table: "GameMatches",
            columns: new[] { "WorkspaceId", "Tool", "LessonId", "TeamBId" });

        migrationBuilder.CreateIndex(
            name: "IX_LessonParticipants_WorkspaceId_Revision",
            table: "LessonParticipants",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_Lessons_WorkspaceId_Revision",
            table: "Lessons",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_LessonTimers_WorkspaceId_Revision",
            table: "LessonTimers",
            columns: new[] { "WorkspaceId", "Revision" });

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

        migrationBuilder.CreateIndex(
            name: "IX_Schedules_WorkspaceId_Revision",
            table: "Schedules",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_Schedules_WorkspaceId_Tool_LessonId",
            table: "Schedules",
            columns: new[] { "WorkspaceId", "Tool", "LessonId" },
            unique: true,
            filter: "DeletedUtc IS NULL");

        migrationBuilder.CreateIndex(
            name: "IX_TaskSets_WorkspaceId_Revision",
            table: "TaskSets",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_TeachingLayouts_WorkspaceId_ActiveSetId",
            table: "TeachingLayouts",
            columns: new[] { "WorkspaceId", "ActiveSetId" });

        migrationBuilder.CreateIndex(
            name: "IX_TeachingLayouts_WorkspaceId_Revision",
            table: "TeachingLayouts",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_TeamMembers_WorkspaceId_Revision",
            table: "TeamMembers",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_TeamPins_WorkspaceId_Revision",
            table: "TeamPins",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_Teams_WorkspaceId_Revision",
            table: "Teams",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_ToolSelections_WorkspaceId_Revision",
            table: "ToolSelections",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_ToolSelections_WorkspaceId_Tool_LessonId",
            table: "ToolSelections",
            columns: new[] { "WorkspaceId", "Tool", "LessonId" });

        migrationBuilder.CreateIndex(
            name: "IX_TurnParticipants_WorkspaceId_Revision",
            table: "TurnParticipants",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_TurnSessions_WorkspaceId_Revision",
            table: "TurnSessions",
            columns: new[] { "WorkspaceId", "Revision" });

        migrationBuilder.CreateIndex(
            name: "IX_TurnSessions_WorkspaceId_SetId_RoundId_FirstBoxId",
            table: "TurnSessions",
            columns: new[] { "WorkspaceId", "SetId", "RoundId", "FirstBoxId" });

        migrationBuilder.CreateIndex(
            name: "IX_Workspaces_EmailHash",
            table: "Workspaces",
            column: "EmailHash",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Workspaces_RecoveryKeyHash",
            table: "Workspaces",
            column: "RecoveryKeyHash",
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "ClassPupils");

        migrationBuilder.DropTable(
            name: "CourtChoices");

        migrationBuilder.DropTable(
            name: "Divisions");

        migrationBuilder.DropTable(
            name: "DrawStates");

        migrationBuilder.DropTable(
            name: "EmailChallenges");

        migrationBuilder.DropTable(
            name: "EmailLookupKeys");

        migrationBuilder.DropTable(
            name: "LessonParticipants");

        migrationBuilder.DropTable(
            name: "LessonTimers");

        migrationBuilder.DropTable(
            name: "MutationReceipts");

        migrationBuilder.DropTable(
            name: "Pairings");

        migrationBuilder.DropTable(
            name: "TeachingLayouts");

        migrationBuilder.DropTable(
            name: "TeamMembers");

        migrationBuilder.DropTable(
            name: "TeamPins");

        migrationBuilder.DropTable(
            name: "ToolSelections");

        migrationBuilder.DropTable(
            name: "TurnParticipants");

        migrationBuilder.DropTable(
            name: "Classes");

        migrationBuilder.DropTable(
            name: "GameMatches");

        migrationBuilder.DropTable(
            name: "DeviceSessions");

        migrationBuilder.DropTable(
            name: "TurnSessions");

        migrationBuilder.DropTable(
            name: "Schedules");

        migrationBuilder.DropTable(
            name: "Teams");

        migrationBuilder.DropTable(
            name: "CabinetBoxes");

        migrationBuilder.DropTable(
            name: "Lessons");

        migrationBuilder.DropTable(
            name: "CabinetRounds");

        migrationBuilder.DropTable(
            name: "CabinetTasks");

        migrationBuilder.DropTable(
            name: "TaskSets");

        migrationBuilder.DropTable(
            name: "Workspaces");
    }
}
