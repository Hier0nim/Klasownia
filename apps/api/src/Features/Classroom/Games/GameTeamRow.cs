using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

[PrimaryKey(nameof(WorkspaceId), nameof(GameId), nameof(Position))]
internal sealed class GameTeamRow
{
    private GameTeamRow() { }

    public Guid WorkspaceId { get; private init; }
    public string GameId { get; private init; } = "";
    public int Position { get; private init; }
    public Guid RowId { get; private init; }
    public byte[] NameCipher { get; private set; } = [];
    public byte[]? TeamIdCipher { get; private set; }
    public long? Color { get; private set; }
    public byte[] MembersCipher { get; private set; } = [];
    public byte[]? ExtensionsCipher { get; private set; }

    internal static string Scope(Guid rowId) => $"game-team:{rowId:D}";

    internal static GameTeamRow Create(Guid workspaceId, string gameId, int position,
        GameWire.Team value, RowProtector protector)
    {
        var row = new GameTeamRow
        {
            WorkspaceId = workspaceId,
            GameId = gameId,
            Position = position,
            RowId = Guid.NewGuid(),
        };
        row.Update(value, protector);
        return row;
    }

    internal void Update(GameWire.Team value, RowProtector protector)
    {
        var cells = protector.For(Scope(RowId));
        NameCipher = cells.Protect("name", value.Name);
        TeamIdCipher = cells.Optional("team-id", value.TeamId);
        Color = value.Color;
        MembersCipher = ProtectedJson.Seal(cells, "members", value.Members);
        ExtensionsCipher = ProtectedJson.Extras(cells, "extensions", value.Extra);
    }
}
