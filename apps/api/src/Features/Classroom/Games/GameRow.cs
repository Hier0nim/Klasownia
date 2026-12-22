using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Classroom;

[PrimaryKey(nameof(WorkspaceId), nameof(GameId))]
internal sealed class GameRow
{
    private GameRow() { }

    public Guid WorkspaceId { get; private init; }
    public string GameId { get; private init; } = "";
    public Guid RowId { get; private init; }
    public byte[] NameCipher { get; private set; } = [];
    public bool? Archived { get; private set; }
    public Guid? DraftGroupId { get; private set; }
    public int Courts { get; private set; }
    public int Duration { get; private set; }
    public int Minutes { get; private set; }
    public int Change { get; private set; }
    public bool Score { get; private set; }
    public string Stage { get; private set; } = "";
    public bool HasCourtChoices { get; private set; }
    public bool HasRoster { get; private set; }
    public byte[]? RosterClassIdCipher { get; private set; }
    public byte[]? RosterLabelCipher { get; private set; }
    public byte[]? RosterStudentsCipher { get; private set; }
    public byte[]? RosterExcludedCipher { get; private set; }
    public byte[]? RosterExtensionsCipher { get; private set; }
    public byte[]? ExtensionsCipher { get; private set; }

    internal static string Scope(Guid rowId) => $"game:{rowId:D}";

    internal static GameRow Create(Guid workspaceId, string gameId, GameWire.Game value,
        RowProtector protector)
    {
        var row = new GameRow { WorkspaceId = workspaceId, GameId = gameId, RowId = Guid.NewGuid() };
        row.Update(value, protector);
        return row;
    }

    // Historical roster labels and detached team copies do not own a group slot.
    internal static Guid? DraftGroup(GameWire.Game value) =>
        value.Data.Stage == "setup" && value.Archived != true &&
        Guid.TryParseExact(value.Roster?.ClassId, "D", out var id) && id.ToString("D") == value.Roster?.ClassId
            ? id : null;

    internal void Update(GameWire.Game value, RowProtector protector)
    {
        var cells = protector.For(Scope(RowId));
        NameCipher = cells.Protect("name", value.Header.Name);
        Archived = value.Archived;
        DraftGroupId = DraftGroup(value);
        Courts = value.Data.Courts;
        Duration = value.Data.Duration;
        Minutes = value.Data.Minutes;
        Change = value.Data.Change;
        Score = value.Data.Score;
        Stage = value.Data.Stage;
        HasCourtChoices = value.Data.CourtChoices is not null;
        ExtensionsCipher = ProtectedJson.Extras(cells, "extensions", value.Data.Extra);
        if (value.Roster is null)
        {
            HasRoster = false;
            RosterClassIdCipher = null;
            RosterLabelCipher = null;
            RosterStudentsCipher = null;
            RosterExcludedCipher = null;
            RosterExtensionsCipher = null;
            return;
        }
        HasRoster = true;
        RosterClassIdCipher = cells.Protect("roster-class-id", value.Roster.ClassId);
        RosterLabelCipher = cells.Protect("roster-label", value.Roster.Label);
        RosterStudentsCipher = ProtectedJson.Seal(cells, "roster-students", value.Roster.Students);
        RosterExcludedCipher = ProtectedJson.Seal(cells, "roster-excluded", value.Roster.Excluded);
        RosterExtensionsCipher = ProtectedJson.Extras(cells, "roster-extensions",
            value.Roster.Extra);
    }
}
