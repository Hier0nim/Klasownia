using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

[PrimaryKey(nameof(WorkspaceId), nameof(GameId), nameof(Position))]
internal sealed class GameMatchRow
{
    private GameMatchRow() { }

    public Guid WorkspaceId { get; private init; }
    public string GameId { get; private init; } = "";
    public int Position { get; private init; }
    public Guid RowId { get; private init; }
    public long A { get; private set; }
    public long B { get; private set; }
    public long Slot { get; private set; }
    public long Court { get; private set; }
    public bool Started { get; private set; }
    public bool Done { get; private set; }
    public bool? ResumeOnSession { get; private set; }
    public byte[] ScoreCipher { get; private set; } = [];
    public long ClockSeconds { get; private set; }
    public long ClockLeft { get; private set; }
    public long ClockEnds { get; private set; }
    public byte[]? ClockExtensionsCipher { get; private set; }
    public byte[]? TeamsCipher { get; private set; }
    public byte[]? ExtensionsCipher { get; private set; }
    /// <summary>Batch that last changed this match; unchanged matches keep their previous batch.</summary>
    public Guid Revision { get; private set; }

    internal static string Scope(Guid rowId) => $"game-match:{rowId:D}";

    internal static GameMatchRow Create(Guid workspaceId, string gameId, int position,
        GameWire.Fixture value, Guid revision, RowProtector protector)
    {
        var row = new GameMatchRow
        {
            WorkspaceId = workspaceId,
            GameId = gameId,
            Position = position,
            RowId = Guid.NewGuid(),
        };
        row.Update(value, revision, protector);
        return row;
    }

    internal void Update(GameWire.Fixture value, Guid revision, RowProtector protector)
    {
        Revision = revision;
        var cells = protector.For(Scope(RowId));
        A = value.A;
        B = value.B;
        Slot = value.Slot;
        Court = value.Court;
        Started = value.Started;
        Done = value.Done;
        ResumeOnSession = value.ResumeOnSession;
        ScoreCipher = ProtectedJson.Seal(cells, "score", value.Score);
        ClockSeconds = value.Clock.Seconds;
        ClockLeft = value.Clock.Left;
        ClockEnds = value.Clock.Ends;
        ClockExtensionsCipher = ProtectedJson.Extras(cells, "clock-extensions",
            value.Clock.Extra);
        TeamsCipher = value.Teams is null ? null : ProtectedJson.Seal(cells, "teams", value.Teams);
        ExtensionsCipher = ProtectedJson.Extras(cells, "extensions", value.Extra);
    }
}
