using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

[PrimaryKey(nameof(WorkspaceId), nameof(TournamentId), nameof(Position))]
internal sealed class OccupancySlotRow
{
    private OccupancySlotRow() { }

    public Guid WorkspaceId { get; private init; }
    public string TournamentId { get; private init; } = "";
    public int Position { get; private init; }
    public long SlotIndex { get; private set; }

    internal static OccupancySlotRow Create(Guid workspaceId, string tournamentId, int position,
        long slotIndex) => new()
        {
            WorkspaceId = workspaceId,
            TournamentId = tournamentId,
            Position = position,
            SlotIndex = slotIndex,
        };

    internal void Update(long slotIndex) => SlotIndex = slotIndex;
}
