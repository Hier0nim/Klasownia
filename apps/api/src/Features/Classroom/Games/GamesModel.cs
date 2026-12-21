using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

/// <summary>Typed tables for Gramy records, isolated per workspace through composite keys.</summary>
internal static class GamesModel
{
    internal static void Configure(ModelBuilder modelBuilder)
    {
        var game = modelBuilder.Entity<GameRow>();
        game.ToTable("ClassroomGames", table =>
        {
            table.HasCheckConstraint("CK_ClassroomGames_GameId", "length(\"GameId\") BETWEEN 1 AND 128");
            table.HasCheckConstraint("CK_ClassroomGames_Courts", "\"Courts\" BETWEEN 1 AND 12");
            table.HasCheckConstraint("CK_ClassroomGames_Duration", "\"Duration\" BETWEEN 1 AND 240");
            table.HasCheckConstraint("CK_ClassroomGames_Minutes", "\"Minutes\" BETWEEN 1 AND 90");
            table.HasCheckConstraint("CK_ClassroomGames_Change", "\"Change\" BETWEEN 0 AND 30");
            table.HasCheckConstraint("CK_ClassroomGames_Stage",
                "\"Stage\" IN ('setup', 'live', 'paused', 'finished')");
        });
        game.HasKey(row => new { row.WorkspaceId, row.GameId });
        game.HasIndex(row => new { row.WorkspaceId, row.DraftGroupId }).IsUnique();
        game.HasIndex(row => new { row.WorkspaceId, row.RowId }).IsUnique();
        game.HasOne<Workspace>().WithMany().HasForeignKey(row => row.WorkspaceId)
            .OnDelete(DeleteBehavior.Cascade);

        var team = modelBuilder.Entity<GameTeamRow>();
        team.ToTable("ClassroomGameTeams", table =>
        {
            table.HasCheckConstraint("CK_ClassroomGameTeams_Position", "\"Position\" >= 0");
            table.HasCheckConstraint("CK_ClassroomGameTeams_Color",
                "\"Color\" IS NULL OR \"Color\" >= 0");
        });
        team.HasKey(row => new { row.WorkspaceId, row.GameId, row.Position });
        team.HasIndex(row => new { row.WorkspaceId, row.RowId }).IsUnique();
        team.HasOne<GameRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.GameId })
            .OnDelete(DeleteBehavior.Cascade);

        var match = modelBuilder.Entity<GameMatchRow>();
        match.ToTable("ClassroomGameMatches", table =>
        {
            table.HasCheckConstraint("CK_ClassroomGameMatches_Position", "\"Position\" >= 0");
            table.HasCheckConstraint("CK_ClassroomGameMatches_Teams",
                "\"A\" >= 0 AND \"B\" >= 0 AND \"A\" <> \"B\"");
            table.HasCheckConstraint("CK_ClassroomGameMatches_Slot", "\"Slot\" >= 1");
            table.HasCheckConstraint("CK_ClassroomGameMatches_Court", "\"Court\" >= 1");
            table.HasCheckConstraint("CK_ClassroomGameMatches_Clock",
                "\"ClockSeconds\" >= 0 AND \"ClockLeft\" >= 0 AND \"ClockEnds\" >= 0");
        });
        match.HasKey(row => new { row.WorkspaceId, row.GameId, row.Position });
        match.HasIndex(row => new { row.WorkspaceId, row.RowId }).IsUnique();
        match.HasOne<GameRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.GameId })
            .OnDelete(DeleteBehavior.Cascade);

        var choice = modelBuilder.Entity<GameCourtChoiceRow>();
        choice.ToTable("ClassroomGameCourtChoices");
        choice.HasKey(row => new { row.WorkspaceId, row.GameId, row.Position });
        choice.HasOne<GameRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.GameId })
            .OnDelete(DeleteBehavior.Cascade);

        var play = modelBuilder.Entity<PlayRow>();
        play.ToTable("ClassroomPlays", table =>
            table.HasCheckConstraint("CK_ClassroomPlays_State",
                "\"State\" IN ('open', 'started', 'completed')"));
        play.HasKey(row => new { row.WorkspaceId, row.TournamentId });
        play.HasOne<Workspace>().WithMany().HasForeignKey(row => row.WorkspaceId)
            .OnDelete(DeleteBehavior.Cascade);

        var schedule = modelBuilder.Entity<ScheduleRow>();
        schedule.ToTable("ClassroomSchedules");
        schedule.HasKey(row => new { row.WorkspaceId, row.TournamentId });
        schedule.HasOne<Workspace>().WithMany().HasForeignKey(row => row.WorkspaceId)
            .OnDelete(DeleteBehavior.Cascade);
        schedule.HasOne<PlayRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.TournamentId })
            .OnDelete(DeleteBehavior.Restrict);

        var scheduledMatch = modelBuilder.Entity<ScheduleMatchRow>();
        scheduledMatch.ToTable("ClassroomScheduleMatches", table =>
            table.HasCheckConstraint("CK_ClassroomScheduleMatches_Position", "\"Position\" >= 0"));
        scheduledMatch.HasKey(row => new { row.WorkspaceId, row.TournamentId, row.Position });
        scheduledMatch.HasOne<ScheduleRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.TournamentId })
            .OnDelete(DeleteBehavior.Cascade);

        var occupancy = modelBuilder.Entity<OccupancyRow>();
        occupancy.ToTable("ClassroomOccupancies");
        occupancy.HasKey(row => new { row.WorkspaceId, row.TournamentId });
        occupancy.HasOne<Workspace>().WithMany().HasForeignKey(row => row.WorkspaceId)
            .OnDelete(DeleteBehavior.Cascade);
        occupancy.HasOne<PlayRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.TournamentId })
            .OnDelete(DeleteBehavior.Restrict);

        var slot = modelBuilder.Entity<OccupancySlotRow>();
        slot.ToTable("ClassroomOccupancySlots", table =>
        {
            table.HasCheckConstraint("CK_ClassroomOccupancySlots_Position", "\"Position\" >= 0");
            table.HasCheckConstraint("CK_ClassroomOccupancySlots_SlotIndex",
                "\"SlotIndex\" BETWEEN 0 AND 1000000");
        });
        slot.HasKey(row => new { row.WorkspaceId, row.TournamentId, row.Position });
        slot.HasOne<OccupancyRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.TournamentId })
            .OnDelete(DeleteBehavior.Cascade);

        var score = modelBuilder.Entity<ScoreRow>();
        score.ToTable("ClassroomScores", table =>
        {
            table.HasCheckConstraint("CK_ClassroomScores_Home",
                "\"Home\" BETWEEN 0 AND 1000000");
            table.HasCheckConstraint("CK_ClassroomScores_Away",
                "\"Away\" BETWEEN 0 AND 1000000");
        });
        score.HasKey(row => new { row.WorkspaceId, row.TournamentId, row.MatchId });
        score.HasOne<PlayRow>().WithMany()
            .HasForeignKey(row => new { row.WorkspaceId, row.TournamentId })
            .OnDelete(DeleteBehavior.Restrict);
    }
}
