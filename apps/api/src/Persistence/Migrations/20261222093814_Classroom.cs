using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Klasownia.Api.Persistence.Migrations;

/// <inheritdoc />
public partial class Classroom : Migration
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
                Generation = table.Column<Guid>(type: "TEXT", nullable: false),
                Cursor = table.Column<long>(type: "INTEGER", nullable: false),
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
            name: "BatchReceipt",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                BatchId = table.Column<Guid>(type: "TEXT", nullable: false),
                Generation = table.Column<Guid>(type: "TEXT", nullable: false),
                MergedVersion = table.Column<Guid>(type: "TEXT", nullable: true),
                Cursor = table.Column<long>(type: "INTEGER", nullable: false),
                CommittedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                ProtectedHash = table.Column<byte[]>(type: "BLOB", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_BatchReceipt", x => new { x.WorkspaceId, x.BatchId });
                table.ForeignKey(
                    name: "FK_BatchReceipt_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomCabinets",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                CabinetId = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                Color = table.Column<int>(type: "INTEGER", nullable: false),
                Demo = table.Column<bool>(type: "INTEGER", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomCabinets", x => new { x.WorkspaceId, x.CabinetId });
                table.ForeignKey(
                    name: "FK_ClassroomCabinets_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomGames",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GameId = table.Column<string>(type: "TEXT", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                Archived = table.Column<bool>(type: "INTEGER", nullable: true),
                Courts = table.Column<int>(type: "INTEGER", nullable: false),
                Duration = table.Column<int>(type: "INTEGER", nullable: false),
                Minutes = table.Column<int>(type: "INTEGER", nullable: false),
                Change = table.Column<int>(type: "INTEGER", nullable: false),
                Score = table.Column<bool>(type: "INTEGER", nullable: false),
                Stage = table.Column<string>(type: "TEXT", nullable: false),
                HasCourtChoices = table.Column<bool>(type: "INTEGER", nullable: false),
                HasRoster = table.Column<bool>(type: "INTEGER", nullable: false),
                DraftGroupId = table.Column<Guid>(type: "TEXT", nullable: true),
                RosterClassIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                RosterLabelCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                RosterStudentsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                RosterExcludedCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                RosterExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomGames", x => new { x.WorkspaceId, x.GameId });
                table.CheckConstraint("CK_ClassroomGames_Change", "\"Change\" BETWEEN 0 AND 30");
                table.CheckConstraint("CK_ClassroomGames_Courts", "\"Courts\" BETWEEN 1 AND 12");
                table.CheckConstraint("CK_ClassroomGames_Duration", "\"Duration\" BETWEEN 1 AND 240");
                table.CheckConstraint("CK_ClassroomGames_GameId", "length(\"GameId\") BETWEEN 1 AND 128");
                table.CheckConstraint("CK_ClassroomGames_Minutes", "\"Minutes\" BETWEEN 1 AND 90");
                table.CheckConstraint("CK_ClassroomGames_Stage", "\"Stage\" IN ('setup', 'live', 'paused', 'finished')");
                table.ForeignKey(
                    name: "FK_ClassroomGames_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomPlays",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                TournamentId = table.Column<string>(type: "TEXT", nullable: false),
                State = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomPlays", x => new { x.WorkspaceId, x.TournamentId });
                table.CheckConstraint("CK_ClassroomPlays_State", "\"State\" IN ('open', 'started', 'completed')");
                table.ForeignKey(
                    name: "FK_ClassroomPlays_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomTimers",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Status = table.Column<string>(type: "TEXT", maxLength: 16, nullable: false),
                Mode = table.Column<string>(type: "TEXT", maxLength: 16, nullable: false),
                WorkMs = table.Column<long>(type: "INTEGER", nullable: false),
                RestMs = table.Column<long>(type: "INTEGER", nullable: false),
                Count = table.Column<long>(type: "INTEGER", nullable: false),
                Sound = table.Column<bool>(type: "INTEGER", nullable: false),
                Phase = table.Column<string>(type: "TEXT", nullable: true),
                Round = table.Column<long>(type: "INTEGER", nullable: true),
                DeadlineMs = table.Column<long>(type: "INTEGER", nullable: true),
                RemainingMs = table.Column<long>(type: "INTEGER", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomTimers", x => x.WorkspaceId);
                table.ForeignKey(
                    name: "FK_ClassroomTimers_Workspaces_WorkspaceId",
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
                ProtectedName = table.Column<string>(type: "TEXT", nullable: true),
                IsPaired = table.Column<bool>(type: "INTEGER", nullable: false),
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
            name: "GroupArrangements",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                ArrangementId = table.Column<Guid>(type: "TEXT", nullable: false),
                SourceGroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                Mode = table.Column<string>(type: "TEXT", nullable: false),
                Value = table.Column<int>(type: "INTEGER", nullable: false),
                Count = table.Column<int>(type: "INTEGER", nullable: true),
                Size = table.Column<int>(type: "INTEGER", nullable: true),
                CapturedPresent = table.Column<bool>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupArrangements", x => new { x.WorkspaceId, x.ArrangementId });
                table.ForeignKey(
                    name: "FK_GroupArrangements_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupScopes",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                Scope = table.Column<string>(type: "TEXT", nullable: false),
                Tool = table.Column<string>(type: "TEXT", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupScopes", x => new { x.WorkspaceId, x.GroupId });
                table.ForeignKey(
                    name: "FK_GroupScopes_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "RecordRevision",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Kind = table.Column<string>(type: "TEXT", nullable: false),
                Owner = table.Column<string>(type: "TEXT", nullable: false),
                Child = table.Column<string>(type: "TEXT", nullable: false),
                Version = table.Column<Guid>(type: "TEXT", nullable: false),
                Cursor = table.Column<long>(type: "INTEGER", nullable: false),
                Deleted = table.Column<bool>(type: "INTEGER", nullable: false),
                ValueBytes = table.Column<int>(type: "INTEGER", nullable: false),
                CreatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false),
                DeletedUtc = table.Column<DateTime>(type: "TEXT", nullable: true),
                UpdatedUtc = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_RecordRevision", x => new { x.WorkspaceId, x.Kind, x.Owner, x.Child });
                table.ForeignKey(
                    name: "FK_RecordRevision_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomCabinetRounds",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                CabinetId = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                Number = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomCabinetRounds", x => new { x.WorkspaceId, x.CabinetId });
                table.ForeignKey(
                    name: "FK_ClassroomCabinetRounds_ClassroomCabinets_WorkspaceId_CabinetId",
                    columns: x => new { x.WorkspaceId, x.CabinetId },
                    principalTable: "ClassroomCabinets",
                    principalColumns: new[] { "WorkspaceId", "CabinetId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomCabinetTasks",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                CabinetId = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                TaskId = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                TitleCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                UrlCipher = table.Column<byte[]>(type: "BLOB", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomCabinetTasks", x => new { x.WorkspaceId, x.CabinetId, x.TaskId });
                table.ForeignKey(
                    name: "FK_ClassroomCabinetTasks_ClassroomCabinets_WorkspaceId_CabinetId",
                    columns: x => new { x.WorkspaceId, x.CabinetId },
                    principalTable: "ClassroomCabinets",
                    principalColumns: new[] { "WorkspaceId", "CabinetId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomGameCourtChoices",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GameId = table.Column<string>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                Key = table.Column<string>(type: "TEXT", nullable: false),
                MatchIndex = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomGameCourtChoices", x => new { x.WorkspaceId, x.GameId, x.Position });
                table.ForeignKey(
                    name: "FK_ClassroomGameCourtChoices_ClassroomGames_WorkspaceId_GameId",
                    columns: x => new { x.WorkspaceId, x.GameId },
                    principalTable: "ClassroomGames",
                    principalColumns: new[] { "WorkspaceId", "GameId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomGameMatches",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GameId = table.Column<string>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                A = table.Column<long>(type: "INTEGER", nullable: false),
                B = table.Column<long>(type: "INTEGER", nullable: false),
                Slot = table.Column<long>(type: "INTEGER", nullable: false),
                Court = table.Column<long>(type: "INTEGER", nullable: false),
                Started = table.Column<bool>(type: "INTEGER", nullable: false),
                Done = table.Column<bool>(type: "INTEGER", nullable: false),
                ResumeOnSession = table.Column<bool>(type: "INTEGER", nullable: true),
                ScoreCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                ClockSeconds = table.Column<long>(type: "INTEGER", nullable: false),
                ClockLeft = table.Column<long>(type: "INTEGER", nullable: false),
                ClockEnds = table.Column<long>(type: "INTEGER", nullable: false),
                ClockExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                TeamsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Revision = table.Column<Guid>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomGameMatches", x => new { x.WorkspaceId, x.GameId, x.Position });
                table.CheckConstraint("CK_ClassroomGameMatches_Clock", "\"ClockSeconds\" >= 0 AND \"ClockLeft\" >= 0 AND \"ClockEnds\" >= 0");
                table.CheckConstraint("CK_ClassroomGameMatches_Court", "\"Court\" >= 1");
                table.CheckConstraint("CK_ClassroomGameMatches_Position", "\"Position\" >= 0");
                table.CheckConstraint("CK_ClassroomGameMatches_Slot", "\"Slot\" >= 1");
                table.CheckConstraint("CK_ClassroomGameMatches_Teams", "\"A\" >= 0 AND \"B\" >= 0 AND \"A\" <> \"B\"");
                table.ForeignKey(
                    name: "FK_ClassroomGameMatches_ClassroomGames_WorkspaceId_GameId",
                    columns: x => new { x.WorkspaceId, x.GameId },
                    principalTable: "ClassroomGames",
                    principalColumns: new[] { "WorkspaceId", "GameId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomGameTeams",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GameId = table.Column<string>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                TeamIdCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                Color = table.Column<long>(type: "INTEGER", nullable: true),
                MembersCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                ExtensionsCipher = table.Column<byte[]>(type: "BLOB", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomGameTeams", x => new { x.WorkspaceId, x.GameId, x.Position });
                table.CheckConstraint("CK_ClassroomGameTeams_Color", "\"Color\" IS NULL OR \"Color\" >= 0");
                table.CheckConstraint("CK_ClassroomGameTeams_Position", "\"Position\" >= 0");
                table.ForeignKey(
                    name: "FK_ClassroomGameTeams_ClassroomGames_WorkspaceId_GameId",
                    columns: x => new { x.WorkspaceId, x.GameId },
                    principalTable: "ClassroomGames",
                    principalColumns: new[] { "WorkspaceId", "GameId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomOccupancies",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                TournamentId = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomOccupancies", x => new { x.WorkspaceId, x.TournamentId });
                table.ForeignKey(
                    name: "FK_ClassroomOccupancies_ClassroomPlays_WorkspaceId_TournamentId",
                    columns: x => new { x.WorkspaceId, x.TournamentId },
                    principalTable: "ClassroomPlays",
                    principalColumns: new[] { "WorkspaceId", "TournamentId" },
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_ClassroomOccupancies_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomSchedules",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                TournamentId = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomSchedules", x => new { x.WorkspaceId, x.TournamentId });
                table.ForeignKey(
                    name: "FK_ClassroomSchedules_ClassroomPlays_WorkspaceId_TournamentId",
                    columns: x => new { x.WorkspaceId, x.TournamentId },
                    principalTable: "ClassroomPlays",
                    principalColumns: new[] { "WorkspaceId", "TournamentId" },
                    onDelete: ReferentialAction.Restrict);
                table.ForeignKey(
                    name: "FK_ClassroomSchedules_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomScores",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                TournamentId = table.Column<string>(type: "TEXT", nullable: false),
                MatchId = table.Column<string>(type: "TEXT", nullable: false),
                Home = table.Column<long>(type: "INTEGER", nullable: false),
                Away = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomScores", x => new { x.WorkspaceId, x.TournamentId, x.MatchId });
                table.CheckConstraint("CK_ClassroomScores_Away", "\"Away\" BETWEEN 0 AND 1000000");
                table.CheckConstraint("CK_ClassroomScores_Home", "\"Home\" BETWEEN 0 AND 1000000");
                table.ForeignKey(
                    name: "FK_ClassroomScores_ClassroomPlays_WorkspaceId_TournamentId",
                    columns: x => new { x.WorkspaceId, x.TournamentId },
                    principalTable: "ClassroomPlays",
                    principalColumns: new[] { "WorkspaceId", "TournamentId" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateTable(
            name: "Pairings",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "TEXT", nullable: false),
                ProtectedName = table.Column<string>(type: "TEXT", nullable: true),
                CodeHash = table.Column<byte[]>(type: "BLOB", nullable: false),
                OriginBrowser = table.Column<string>(type: "TEXT", nullable: false),
                OriginSessionId = table.Column<Guid>(type: "TEXT", nullable: true),
                OriginWorkspaceId = table.Column<Guid>(type: "TEXT", nullable: true),
                RequestId = table.Column<Guid>(type: "TEXT", nullable: true),
                RequesterBrowser = table.Column<string>(type: "TEXT", nullable: true),
                RequesterHash = table.Column<byte[]>(type: "BLOB", nullable: true),
                ProtectedComparison = table.Column<string>(type: "TEXT", nullable: true),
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
                table.ForeignKey(
                    name: "FK_Pairings_DeviceSessions_OriginSessionId",
                    column: x => x.OriginSessionId,
                    principalTable: "DeviceSessions",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupArrangementCaptures",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                ArrangementId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                DisplayNameCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                Label = table.Column<long>(type: "INTEGER", nullable: false),
                Guest = table.Column<bool>(type: "INTEGER", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupArrangementCaptures", x => new { x.WorkspaceId, x.ArrangementId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupArrangementCaptures_GroupArrangements_WorkspaceId_ArrangementId",
                    columns: x => new { x.WorkspaceId, x.ArrangementId },
                    principalTable: "GroupArrangements",
                    principalColumns: new[] { "WorkspaceId", "ArrangementId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupArrangementPeople",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                ArrangementId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                DisplayNameCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                Label = table.Column<long>(type: "INTEGER", nullable: false),
                Guest = table.Column<bool>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupArrangementPeople", x => new { x.WorkspaceId, x.ArrangementId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupArrangementPeople_GroupArrangements_WorkspaceId_ArrangementId",
                    columns: x => new { x.WorkspaceId, x.ArrangementId },
                    principalTable: "GroupArrangements",
                    principalColumns: new[] { "WorkspaceId", "ArrangementId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupArrangementPins",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                ArrangementId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupArrangementPins", x => new { x.WorkspaceId, x.ArrangementId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupArrangementPins_GroupArrangements_WorkspaceId_ArrangementId",
                    columns: x => new { x.WorkspaceId, x.ArrangementId },
                    principalTable: "GroupArrangements",
                    principalColumns: new[] { "WorkspaceId", "ArrangementId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupArrangementTeams",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                ArrangementId = table.Column<Guid>(type: "TEXT", nullable: false),
                TeamId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                NamePresent = table.Column<bool>(type: "INTEGER", nullable: false),
                Color = table.Column<int>(type: "INTEGER", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupArrangementTeams", x => new { x.WorkspaceId, x.ArrangementId, x.TeamId });
                table.ForeignKey(
                    name: "FK_GroupArrangementTeams_GroupArrangements_WorkspaceId_ArrangementId",
                    columns: x => new { x.WorkspaceId, x.ArrangementId },
                    principalTable: "GroupArrangements",
                    principalColumns: new[] { "WorkspaceId", "ArrangementId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupDivisions",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                Status = table.Column<string>(type: "TEXT", nullable: false),
                Mode = table.Column<string>(type: "TEXT", nullable: true),
                Count = table.Column<int>(type: "INTEGER", nullable: true),
                Size = table.Column<int>(type: "INTEGER", nullable: true),
                Value = table.Column<int>(type: "INTEGER", nullable: true),
                CapturedPresent = table.Column<bool>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupDivisions", x => new { x.WorkspaceId, x.GroupId });
                table.ForeignKey(
                    name: "FK_GroupDivisions_GroupScopes_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupScopes",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupDraws",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                Status = table.Column<string>(type: "TEXT", nullable: false),
                WinnerId = table.Column<Guid>(type: "TEXT", nullable: true),
                NoRepeat = table.Column<int>(type: "INTEGER", nullable: true),
                Mode = table.Column<string>(type: "TEXT", nullable: true),
                ServedPresent = table.Column<bool>(type: "INTEGER", nullable: false),
                DrawnIdsPresent = table.Column<bool>(type: "INTEGER", nullable: false),
                CapturedPresent = table.Column<bool>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupDraws", x => new { x.WorkspaceId, x.GroupId });
                table.ForeignKey(
                    name: "FK_GroupDraws_GroupScopes_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupScopes",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupLifecycles",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                State = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupLifecycles", x => new { x.WorkspaceId, x.GroupId });
                table.ForeignKey(
                    name: "FK_GroupLifecycles_GroupScopes_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupScopes",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupMemberships",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupMemberships", x => new { x.WorkspaceId, x.GroupId });
                table.ForeignKey(
                    name: "FK_GroupMemberships_GroupScopes_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupScopes",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupNames",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupNames", x => new { x.WorkspaceId, x.GroupId });
                table.ForeignKey(
                    name: "FK_GroupNames_GroupScopes_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupScopes",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupOrders",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupOrders", x => new { x.WorkspaceId, x.GroupId });
                table.ForeignKey(
                    name: "FK_GroupOrders_GroupScopes_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupScopes",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupProfiles",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                DisplayNameCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                Label = table.Column<long>(type: "INTEGER", nullable: false),
                Guest = table.Column<bool>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupProfiles", x => new { x.WorkspaceId, x.GroupId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupProfiles_GroupScopes_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupScopes",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupQuicks",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                Tool = table.Column<string>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupQuicks", x => new { x.WorkspaceId, x.Tool });
                table.ForeignKey(
                    name: "FK_GroupQuicks_GroupScopes_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupScopes",
                    principalColumns: new[] { "WorkspaceId", "GroupId" });
                table.ForeignKey(
                    name: "FK_GroupQuicks_Workspaces_WorkspaceId",
                    column: x => x.WorkspaceId,
                    principalTable: "Workspaces",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupSessions",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupSessions", x => new { x.WorkspaceId, x.GroupId });
                table.ForeignKey(
                    name: "FK_GroupSessions_GroupScopes_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupScopes",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomCabinetBoxes",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                CabinetId = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                BoxId = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                TaskId = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                Opened = table.Column<bool>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomCabinetBoxes", x => new { x.WorkspaceId, x.CabinetId, x.BoxId });
                table.ForeignKey(
                    name: "FK_ClassroomCabinetBoxes_ClassroomCabinetRounds_WorkspaceId_CabinetId",
                    columns: x => new { x.WorkspaceId, x.CabinetId },
                    principalTable: "ClassroomCabinetRounds",
                    principalColumns: new[] { "WorkspaceId", "CabinetId" },
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_ClassroomCabinetBoxes_ClassroomCabinetTasks_WorkspaceId_CabinetId_TaskId",
                    columns: x => new { x.WorkspaceId, x.CabinetId, x.TaskId },
                    principalTable: "ClassroomCabinetTasks",
                    principalColumns: new[] { "WorkspaceId", "CabinetId", "TaskId" },
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_ClassroomCabinetBoxes_ClassroomCabinets_WorkspaceId_CabinetId",
                    columns: x => new { x.WorkspaceId, x.CabinetId },
                    principalTable: "ClassroomCabinets",
                    principalColumns: new[] { "WorkspaceId", "CabinetId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomOccupancySlots",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                TournamentId = table.Column<string>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                SlotIndex = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomOccupancySlots", x => new { x.WorkspaceId, x.TournamentId, x.Position });
                table.CheckConstraint("CK_ClassroomOccupancySlots_Position", "\"Position\" >= 0");
                table.CheckConstraint("CK_ClassroomOccupancySlots_SlotIndex", "\"SlotIndex\" BETWEEN 0 AND 1000000");
                table.ForeignKey(
                    name: "FK_ClassroomOccupancySlots_ClassroomOccupancies_WorkspaceId_TournamentId",
                    columns: x => new { x.WorkspaceId, x.TournamentId },
                    principalTable: "ClassroomOccupancies",
                    principalColumns: new[] { "WorkspaceId", "TournamentId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomScheduleMatches",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                TournamentId = table.Column<string>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                MatchId = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomScheduleMatches", x => new { x.WorkspaceId, x.TournamentId, x.Position });
                table.CheckConstraint("CK_ClassroomScheduleMatches_Position", "\"Position\" >= 0");
                table.ForeignKey(
                    name: "FK_ClassroomScheduleMatches_ClassroomSchedules_WorkspaceId_TournamentId",
                    columns: x => new { x.WorkspaceId, x.TournamentId },
                    principalTable: "ClassroomSchedules",
                    principalColumns: new[] { "WorkspaceId", "TournamentId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupArrangementTeamMembers",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                ArrangementId = table.Column<Guid>(type: "TEXT", nullable: false),
                TeamId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupArrangementTeamMembers", x => new { x.WorkspaceId, x.ArrangementId, x.TeamId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupArrangementTeamMembers_GroupArrangementTeams_WorkspaceId_ArrangementId_TeamId",
                    columns: x => new { x.WorkspaceId, x.ArrangementId, x.TeamId },
                    principalTable: "GroupArrangementTeams",
                    principalColumns: new[] { "WorkspaceId", "ArrangementId", "TeamId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupDivisionCaptures",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                DisplayNameCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                Label = table.Column<long>(type: "INTEGER", nullable: false),
                Guest = table.Column<bool>(type: "INTEGER", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupDivisionCaptures", x => new { x.WorkspaceId, x.GroupId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupDivisionCaptures_GroupDivisions_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupDivisions",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupDivisionPins",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupDivisionPins", x => new { x.WorkspaceId, x.GroupId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupDivisionPins_GroupDivisions_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupDivisions",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupDivisionTeams",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                TeamId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                NamePresent = table.Column<bool>(type: "INTEGER", nullable: false),
                Color = table.Column<int>(type: "INTEGER", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupDivisionTeams", x => new { x.WorkspaceId, x.GroupId, x.TeamId });
                table.ForeignKey(
                    name: "FK_GroupDivisionTeams_GroupDivisions_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupDivisions",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupDrawCaptures",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                DisplayNameCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                Label = table.Column<long>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupDrawCaptures", x => new { x.WorkspaceId, x.GroupId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupDrawCaptures_GroupDraws_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupDraws",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupDrawDrawn",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupDrawDrawn", x => new { x.WorkspaceId, x.GroupId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupDrawDrawn_GroupDraws_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupDraws",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupDrawQueues",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupDrawQueues", x => new { x.WorkspaceId, x.GroupId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupDrawQueues_GroupDraws_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupDraws",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupDrawServed",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupDrawServed", x => new { x.WorkspaceId, x.GroupId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupDrawServed_GroupDraws_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupDraws",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupMembershipEntries",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupMembershipEntries", x => new { x.WorkspaceId, x.GroupId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupMembershipEntries_GroupMemberships_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupMemberships",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupOrderEntries",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupOrderEntries", x => new { x.WorkspaceId, x.GroupId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupOrderEntries_GroupOrders_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupOrders",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupSessionAbsents",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupSessionAbsents", x => new { x.WorkspaceId, x.GroupId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupSessionAbsents_GroupSessions_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupSessions",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupSessionGuests",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupSessionGuests", x => new { x.WorkspaceId, x.GroupId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupSessionGuests_GroupSessions_WorkspaceId_GroupId",
                    columns: x => new { x.WorkspaceId, x.GroupId },
                    principalTable: "GroupSessions",
                    principalColumns: new[] { "WorkspaceId", "GroupId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomCabinetSessions",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                CabinetId = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                RoundId = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                Mode = table.Column<string>(type: "TEXT", maxLength: 16, nullable: false),
                RosterKeyCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                RosterLabelCipher = table.Column<byte[]>(type: "BLOB", nullable: true),
                CurrentCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                HasRoster = table.Column<bool>(type: "INTEGER", nullable: false),
                HasGuests = table.Column<bool>(type: "INTEGER", nullable: false),
                ExtrasCipher = table.Column<byte[]>(type: "BLOB", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomCabinetSessions", x => new { x.WorkspaceId, x.CabinetId });
                table.ForeignKey(
                    name: "FK_ClassroomCabinetSessions_ClassroomCabinetBoxes_WorkspaceId_CabinetId_RoundId",
                    columns: x => new { x.WorkspaceId, x.CabinetId, x.RoundId },
                    principalTable: "ClassroomCabinetBoxes",
                    principalColumns: new[] { "WorkspaceId", "CabinetId", "BoxId" },
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_ClassroomCabinetSessions_ClassroomCabinets_WorkspaceId_CabinetId",
                    columns: x => new { x.WorkspaceId, x.CabinetId },
                    principalTable: "ClassroomCabinets",
                    principalColumns: new[] { "WorkspaceId", "CabinetId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "GroupDivisionTeamMembers",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                GroupId = table.Column<Guid>(type: "TEXT", nullable: false),
                TeamId = table.Column<Guid>(type: "TEXT", nullable: false),
                ParticipantId = table.Column<Guid>(type: "TEXT", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_GroupDivisionTeamMembers", x => new { x.WorkspaceId, x.GroupId, x.TeamId, x.ParticipantId });
                table.ForeignKey(
                    name: "FK_GroupDivisionTeamMembers_GroupDivisionTeams_WorkspaceId_GroupId_TeamId",
                    columns: x => new { x.WorkspaceId, x.GroupId, x.TeamId },
                    principalTable: "GroupDivisionTeams",
                    principalColumns: new[] { "WorkspaceId", "GroupId", "TeamId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomCabinetSessionEntries",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                CabinetId = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                Kind = table.Column<int>(type: "INTEGER", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                ValueCipher = table.Column<byte[]>(type: "BLOB", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomCabinetSessionEntries", x => new { x.WorkspaceId, x.CabinetId, x.RowId });
                table.ForeignKey(
                    name: "FK_ClassroomCabinetSessionEntries_ClassroomCabinetSessions_WorkspaceId_CabinetId",
                    columns: x => new { x.WorkspaceId, x.CabinetId },
                    principalTable: "ClassroomCabinetSessions",
                    principalColumns: new[] { "WorkspaceId", "CabinetId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ClassroomCabinetSessionStudents",
            columns: table => new
            {
                WorkspaceId = table.Column<Guid>(type: "TEXT", nullable: false),
                CabinetId = table.Column<string>(type: "TEXT", maxLength: 128, nullable: false),
                RowId = table.Column<Guid>(type: "TEXT", nullable: false),
                ListKind = table.Column<int>(type: "INTEGER", nullable: false),
                Position = table.Column<int>(type: "INTEGER", nullable: false),
                IdCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                NameCipher = table.Column<byte[]>(type: "BLOB", nullable: false),
                Label = table.Column<long>(type: "INTEGER", nullable: true),
                Temporary = table.Column<bool>(type: "INTEGER", nullable: true),
                Absent = table.Column<bool>(type: "INTEGER", nullable: true),
                ExtrasCipher = table.Column<byte[]>(type: "BLOB", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ClassroomCabinetSessionStudents", x => new { x.WorkspaceId, x.CabinetId, x.RowId });
                table.ForeignKey(
                    name: "FK_ClassroomCabinetSessionStudents_ClassroomCabinetSessions_WorkspaceId_CabinetId",
                    columns: x => new { x.WorkspaceId, x.CabinetId },
                    principalTable: "ClassroomCabinetSessions",
                    principalColumns: new[] { "WorkspaceId", "CabinetId" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_BatchReceipt_WorkspaceId_Cursor",
            table: "BatchReceipt",
            columns: new[] { "WorkspaceId", "Cursor" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ClassroomCabinetBoxes_WorkspaceId_CabinetId_Position",
            table: "ClassroomCabinetBoxes",
            columns: new[] { "WorkspaceId", "CabinetId", "Position" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ClassroomCabinetBoxes_WorkspaceId_CabinetId_TaskId",
            table: "ClassroomCabinetBoxes",
            columns: new[] { "WorkspaceId", "CabinetId", "TaskId" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ClassroomCabinetSessionEntries_WorkspaceId_CabinetId_Kind_Position",
            table: "ClassroomCabinetSessionEntries",
            columns: new[] { "WorkspaceId", "CabinetId", "Kind", "Position" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ClassroomCabinetSessions_WorkspaceId_CabinetId_RoundId",
            table: "ClassroomCabinetSessions",
            columns: new[] { "WorkspaceId", "CabinetId", "RoundId" });

        migrationBuilder.CreateIndex(
            name: "IX_ClassroomCabinetSessionStudents_WorkspaceId_CabinetId_ListKind_Position",
            table: "ClassroomCabinetSessionStudents",
            columns: new[] { "WorkspaceId", "CabinetId", "ListKind", "Position" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ClassroomCabinetTasks_WorkspaceId_CabinetId_Position",
            table: "ClassroomCabinetTasks",
            columns: new[] { "WorkspaceId", "CabinetId", "Position" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ClassroomGameMatches_WorkspaceId_RowId",
            table: "ClassroomGameMatches",
            columns: new[] { "WorkspaceId", "RowId" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ClassroomGames_WorkspaceId_DraftGroupId",
            table: "ClassroomGames",
            columns: new[] { "WorkspaceId", "DraftGroupId" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ClassroomGames_WorkspaceId_RowId",
            table: "ClassroomGames",
            columns: new[] { "WorkspaceId", "RowId" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ClassroomGameTeams_WorkspaceId_RowId",
            table: "ClassroomGameTeams",
            columns: new[] { "WorkspaceId", "RowId" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_DeviceSessions_WorkspaceId",
            table: "DeviceSessions",
            column: "WorkspaceId");

        migrationBuilder.CreateIndex(
            name: "IX_EmailChallenges_EmailHash_ExpiresUtc",
            table: "EmailChallenges",
            columns: new[] { "EmailHash", "ExpiresUtc" });

        migrationBuilder.CreateIndex(
            name: "IX_GroupProfiles_WorkspaceId_GroupId_Label",
            table: "GroupProfiles",
            columns: new[] { "WorkspaceId", "GroupId", "Label" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_GroupQuicks_WorkspaceId_GroupId",
            table: "GroupQuicks",
            columns: new[] { "WorkspaceId", "GroupId" },
            unique: true,
            filter: "\"GroupId\" IS NOT NULL");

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
            name: "IX_Pairings_OriginSessionId",
            table: "Pairings",
            column: "OriginSessionId");

        migrationBuilder.CreateIndex(
            name: "IX_Pairings_RequesterHash",
            table: "Pairings",
            column: "RequesterHash",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Pairings_RequestId",
            table: "Pairings",
            column: "RequestId",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_RecordRevision_WorkspaceId_Cursor",
            table: "RecordRevision",
            columns: new[] { "WorkspaceId", "Cursor" });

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
            name: "BatchReceipt");

        migrationBuilder.DropTable(
            name: "ClassroomCabinetSessionEntries");

        migrationBuilder.DropTable(
            name: "ClassroomCabinetSessionStudents");

        migrationBuilder.DropTable(
            name: "ClassroomGameCourtChoices");

        migrationBuilder.DropTable(
            name: "ClassroomGameMatches");

        migrationBuilder.DropTable(
            name: "ClassroomGameTeams");

        migrationBuilder.DropTable(
            name: "ClassroomOccupancySlots");

        migrationBuilder.DropTable(
            name: "ClassroomScheduleMatches");

        migrationBuilder.DropTable(
            name: "ClassroomScores");

        migrationBuilder.DropTable(
            name: "ClassroomTimers");

        migrationBuilder.DropTable(
            name: "EmailChallenges");

        migrationBuilder.DropTable(
            name: "EmailLookupKeys");

        migrationBuilder.DropTable(
            name: "GroupArrangementCaptures");

        migrationBuilder.DropTable(
            name: "GroupArrangementPeople");

        migrationBuilder.DropTable(
            name: "GroupArrangementPins");

        migrationBuilder.DropTable(
            name: "GroupArrangementTeamMembers");

        migrationBuilder.DropTable(
            name: "GroupDivisionCaptures");

        migrationBuilder.DropTable(
            name: "GroupDivisionPins");

        migrationBuilder.DropTable(
            name: "GroupDivisionTeamMembers");

        migrationBuilder.DropTable(
            name: "GroupDrawCaptures");

        migrationBuilder.DropTable(
            name: "GroupDrawDrawn");

        migrationBuilder.DropTable(
            name: "GroupDrawQueues");

        migrationBuilder.DropTable(
            name: "GroupDrawServed");

        migrationBuilder.DropTable(
            name: "GroupLifecycles");

        migrationBuilder.DropTable(
            name: "GroupMembershipEntries");

        migrationBuilder.DropTable(
            name: "GroupNames");

        migrationBuilder.DropTable(
            name: "GroupOrderEntries");

        migrationBuilder.DropTable(
            name: "GroupProfiles");

        migrationBuilder.DropTable(
            name: "GroupQuicks");

        migrationBuilder.DropTable(
            name: "GroupSessionAbsents");

        migrationBuilder.DropTable(
            name: "GroupSessionGuests");

        migrationBuilder.DropTable(
            name: "Pairings");

        migrationBuilder.DropTable(
            name: "RecordRevision");

        migrationBuilder.DropTable(
            name: "ClassroomCabinetSessions");

        migrationBuilder.DropTable(
            name: "ClassroomGames");

        migrationBuilder.DropTable(
            name: "ClassroomOccupancies");

        migrationBuilder.DropTable(
            name: "ClassroomSchedules");

        migrationBuilder.DropTable(
            name: "GroupArrangementTeams");

        migrationBuilder.DropTable(
            name: "GroupDivisionTeams");

        migrationBuilder.DropTable(
            name: "GroupDraws");

        migrationBuilder.DropTable(
            name: "GroupMemberships");

        migrationBuilder.DropTable(
            name: "GroupOrders");

        migrationBuilder.DropTable(
            name: "GroupSessions");

        migrationBuilder.DropTable(
            name: "DeviceSessions");

        migrationBuilder.DropTable(
            name: "ClassroomCabinetBoxes");

        migrationBuilder.DropTable(
            name: "ClassroomPlays");

        migrationBuilder.DropTable(
            name: "GroupArrangements");

        migrationBuilder.DropTable(
            name: "GroupDivisions");

        migrationBuilder.DropTable(
            name: "ClassroomCabinetRounds");

        migrationBuilder.DropTable(
            name: "ClassroomCabinetTasks");

        migrationBuilder.DropTable(
            name: "GroupScopes");

        migrationBuilder.DropTable(
            name: "ClassroomCabinets");

        migrationBuilder.DropTable(
            name: "Workspaces");
    }
}
