using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

[PrimaryKey(nameof(WorkspaceId), nameof(TournamentId), nameof(Position))]
internal sealed class ScheduleMatchRow
{
    private ScheduleMatchRow() { }

    public Guid WorkspaceId { get; private init; }
    public string TournamentId { get; private init; } = "";
    public int Position { get; private init; }
    public string MatchId { get; private set; } = "";

    internal static ScheduleMatchRow Create(Guid workspaceId, string tournamentId, int position,
        string matchId) => new()
        {
            WorkspaceId = workspaceId,
            TournamentId = tournamentId,
            Position = position,
            MatchId = matchId,
        };

    internal void Update(string matchId) => MatchId = matchId;
}
