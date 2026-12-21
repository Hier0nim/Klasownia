using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

[PrimaryKey(nameof(WorkspaceId), nameof(TournamentId))]
internal sealed class PlayRow
{
    private PlayRow() { }

    public Guid WorkspaceId { get; private init; }
    public string TournamentId { get; private init; } = "";
    public string State { get; private set; } = "";

    internal static PlayRow Create(Guid workspaceId, string tournamentId,
        TournamentWire.Play value) => new()
        {
            WorkspaceId = workspaceId,
            TournamentId = tournamentId,
            State = value.State,
        };

    internal void Update(TournamentWire.Play value) => State = value.State;
}
