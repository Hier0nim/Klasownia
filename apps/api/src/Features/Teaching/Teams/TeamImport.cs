using Klasownia.Api.Teaching.Lessons;
using Klasownia.Api.Teaching.Transfer;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Teams;

internal sealed class TeamImport(ImportRows rows)
{
    internal static void CheckSettings(string mode, int count, int size) =>
        Require(mode is "count" or "size" && count is >= 1 and <= 40 && size is >= 1 and <= 60);

    internal void ImportDivision(Lesson lesson, Groups groups, LessonImport.LessonIds? ids)
    {
        CheckSettings(groups.Mode, groups.Count, groups.Size);
        var division = new Division
        {
            WorkspaceId = rows.WorkspaceId,
            Tool = lesson.Tool,
            LessonId = lesson.RowId,
            BySize = groups.Mode == "size",
            Count = groups.Count,
            Size = groups.Size,
        };
        division.ExtensionsCipher = rows.Keys.For(division).Extras(groups);
        ImportTeams(lesson, groups.Teams, ids?.Teams);
        for (var i = 0; i < groups.Locked.Length; i++)
        {
            var id = groups.Locked[i];
            Id(id);
            var pin = rows.Add(new TeamPin
            {
                WorkspaceId = rows.WorkspaceId,
                Tool = lesson.Tool,
                LessonId = lesson.RowId,
                RowId = ids?.Pins![i] ?? Guid.NewGuid(),
                Position = i,
            });
            pin.SourceIdCipher = rows.Keys.For(pin).Protect("source-id", id);
        }
        rows.Add(division);
    }

    internal Guid[] ImportTeams(Lesson lesson, Side[] teams, LessonImport.TeamIds[]? children)
    {
        var ids = new Guid[teams.Length];
        for (var i = 0; i < teams.Length; i++)
        {
            var side = teams[i];
            Check(side);
            var child = children?[i];
            if (child is not null)
            {
                CheckIds(child.Members, side.Members.Length);
            }
            var team = new Team
            {
                WorkspaceId = rows.WorkspaceId,
                Tool = lesson.Tool,
                LessonId = lesson.RowId,
                RowId = child?.TeamId ?? Guid.NewGuid(),
                Position = i,
                Color = side.Color,
            };
            ids[i] = team.RowId;
            var cells = rows.Keys.For(team);
            team.NameCipher = cells.Protect("name", side.Name);
            team.ExtensionsCipher = cells.Extras(side);
            for (var j = 0; j < side.Members.Length; j++)
            {
                var student = side.Members[j];
                var member = rows.Add(new TeamMember
                {
                    WorkspaceId = rows.WorkspaceId,
                    Tool = lesson.Tool,
                    LessonId = lesson.RowId,
                    TeamId = team.RowId,
                    RowId = child?.Members[j] ?? Guid.NewGuid(),
                    Position = j,
                });
                (member.SourceIdCipher, member.NameCipher, member.AttendanceCipher, member.ExtensionsCipher) =
                    ImportRows.StudentCells(student, rows.Keys.For(member));
            }
            rows.Add(team);
        }
        return ids;
    }
}
