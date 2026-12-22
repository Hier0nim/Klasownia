using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

[PrimaryKey(nameof(WorkspaceId), nameof(GameId), nameof(Position))]
internal sealed class GameCourtChoiceRow
{
    private GameCourtChoiceRow() { }

    public Guid WorkspaceId { get; private init; }
    public string GameId { get; private init; } = "";
    public int Position { get; private init; }
    public string Key { get; private set; } = "";
    public long MatchIndex { get; private set; }

    internal static GameCourtChoiceRow Create(Guid workspaceId, string gameId, int position,
        string key, long matchIndex) => new()
        {
            WorkspaceId = workspaceId,
            GameId = gameId,
            Position = position,
            Key = key,
            MatchIndex = matchIndex,
        };

    internal void Update(string key, long matchIndex)
    {
        Key = key;
        MatchIndex = matchIndex;
    }
}
