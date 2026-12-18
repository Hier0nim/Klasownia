using Klasownia.Api.Classes;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Klasownia.Api.Teaching;

internal static class TeachingModel
{
    private static EntityTypeBuilder<T> Table<T>(ModelBuilder model) where T : class, ITeachingRow
    {
        var table = model.Entity<T>();
        table.ComplexProperty(r => r.Audit, RowAudit.Configure);
        table.Property(r => r.Revision).IsConcurrencyToken();
        table.HasIndex(r => new { r.WorkspaceId, r.Revision });
        return table;
    }

    internal static void Configure(ModelBuilder model)
    {
        Table<TeachingClass>(model).HasOne<Workspace>().WithMany().HasForeignKey(c => c.WorkspaceId);
        Table<ClassPupil>(model).HasOne<TeachingClass>().WithMany().HasForeignKey(p => new { p.WorkspaceId, p.ClassId });
        var teachingLayout = Table<TeachingLayout>(model);
        var lesson = Table<Lesson>(model);
        var toolSelection = Table<ToolSelection>(model);
        var lessonParticipant = Table<LessonParticipant>(model);
        var drawState = Table<DrawState>(model);
        var division = Table<Division>(model);
        var team = Table<Team>(model);
        var teamMember = Table<TeamMember>(model);
        var teamPin = Table<TeamPin>(model);
        var schedule = Table<Schedule>(model);
        var gameMatch = Table<GameMatch>(model);
        var courtChoice = Table<CourtChoice>(model);
        var taskSet = Table<TaskSet>(model);
        var cabinetTask = Table<CabinetTask>(model);
        var cabinetRound = Table<CabinetRound>(model);
        var cabinetBox = Table<CabinetBox>(model);
        var turnSession = Table<TurnSession>(model);
        var turnParticipant = Table<TurnParticipant>(model);
        var lessonTimer = Table<LessonTimer>(model);

        teachingLayout.HasOne<Workspace>().WithMany().HasForeignKey(r => r.WorkspaceId);
        lesson.HasOne<Workspace>().WithMany().HasForeignKey(r => r.WorkspaceId);
        taskSet.HasOne<Workspace>().WithMany().HasForeignKey(r => r.WorkspaceId);
        lessonTimer.HasOne<Workspace>().WithMany().HasForeignKey(r => r.WorkspaceId);
        toolSelection.HasOne<Workspace>().WithMany().HasForeignKey(r => r.WorkspaceId);
        lessonParticipant.HasOne<Lesson>().WithMany().HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId });
        toolSelection.HasOne<Lesson>().WithMany().HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId });
        drawState.HasOne<Lesson>().WithMany().HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId });
        division.HasOne<Lesson>().WithMany().HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId });
        team.HasOne<Lesson>().WithMany().HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId });
        teamPin.HasOne<Lesson>().WithMany().HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId });
        schedule.HasOne<Lesson>().WithMany().HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId });
        teamMember.HasOne<Team>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId, r.TeamId });
        gameMatch.HasOne<Schedule>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId, r.ScheduleId });
        gameMatch.HasOne<Team>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId, r.TeamAId });
        gameMatch.HasOne<Team>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId, r.TeamBId });
        courtChoice.HasOne<GameMatch>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.Tool, r.LessonId, r.ScheduleId, r.MatchId });
        teachingLayout.HasOne<TaskSet>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.ActiveSetId });
        cabinetTask.HasOne<TaskSet>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.SetId });
        cabinetRound.HasOne<TaskSet>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.SetId });
        cabinetBox.HasOne<CabinetRound>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.SetId, r.RoundId });
        cabinetBox.HasOne<CabinetTask>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.SetId, r.TaskId });
        turnSession.HasOne<CabinetRound>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.SetId, r.RoundId });
        turnSession.HasOne<CabinetBox>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.SetId, r.RoundId, r.FirstBoxId });
        turnParticipant.HasOne<TurnSession>().WithMany()
            .HasForeignKey(r => new { r.WorkspaceId, r.SetId, r.RoundId });
        cabinetBox.HasIndex(b => new { b.WorkspaceId, b.SetId, b.RoundId, b.TaskId }).IsUnique();
        cabinetRound.HasIndex(r => new { r.WorkspaceId, r.SetId }).IsUnique().HasFilter("DeletedUtc IS NULL");
        schedule.HasIndex(r => new { r.WorkspaceId, r.Tool, r.LessonId }).IsUnique().HasFilter("DeletedUtc IS NULL");
        gameMatch.HasIndex(r => new { r.WorkspaceId, r.Tool, r.LessonId, r.ScheduleId, r.Court })
            .IsUnique().HasFilter("Started = 1 AND Done = 0 AND DeletedUtc IS NULL");
    }
}
