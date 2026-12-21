using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

[PrimaryKey(nameof(WorkspaceId), nameof(TournamentId), nameof(MatchId))]
internal sealed class ScoreRow
{
    private ScoreRow() { }

    public Guid WorkspaceId { get; private init; }
    public string TournamentId { get; private init; } = "";
    public string MatchId { get; private init; } = "";
    public long Home { get; private set; }
    public long Away { get; private set; }

    internal static ScoreRow Create(Guid workspaceId, string tournamentId, string matchId,
        TournamentWire.Score value) => new()
        {
            WorkspaceId = workspaceId,
            TournamentId = tournamentId,
            MatchId = matchId,
            Home = value.Home,
            Away = value.Away,
        };

    internal void Update(TournamentWire.Score value)
    {
        Home = value.Home;
        Away = value.Away;
    }
}
