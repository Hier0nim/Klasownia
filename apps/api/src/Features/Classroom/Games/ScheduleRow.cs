using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

[PrimaryKey(nameof(WorkspaceId), nameof(TournamentId))]
internal sealed class ScheduleRow
{
    private ScheduleRow() { }

    public Guid WorkspaceId { get; private init; }
    public string TournamentId { get; private init; } = "";

    internal static ScheduleRow Create(Guid workspaceId, string tournamentId) => new()
    {
        WorkspaceId = workspaceId,
        TournamentId = tournamentId,
    };
}
