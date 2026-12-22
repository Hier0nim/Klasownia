using System.Text.Json;

namespace Klasownia.Api.Classroom;

/// <summary>Project stored rows back to their validated web wire value objects.</summary>
internal static class GamesProjection
{
    internal static GameWire.Game ReadGame(GameRow row, IReadOnlyList<GameTeamRow> teams,
        IReadOnlyList<GameMatchRow> matches, IReadOnlyList<GameCourtChoiceRow> choices,
        RowProtector protector)
    {
        var cells = protector.For(GameRow.Scope(row.RowId));
        GameWire.Roster? roster = null;
        if (row.HasRoster)
        {
            roster = new GameWire.Roster
            {
                ClassId = cells.Read("roster-class-id", row.RosterClassIdCipher!),
                Label = cells.Read("roster-label", row.RosterLabelCipher!),
                Students = ProtectedJson.Open<GameWire.Student[]>(cells, "roster-students",
                    row.RosterStudentsCipher!),
                Excluded = ProtectedJson.Open<string[]>(cells, "roster-excluded",
                    row.RosterExcludedCipher!),
                Extra = ProtectedJson.Extras(cells, "roster-extensions",
                    row.RosterExtensionsCipher),
            };
        }
        Dictionary<string, long>? courtChoices = null;
        if (row.HasCourtChoices)
        {
            courtChoices = new Dictionary<string, long>(StringComparer.Ordinal);
            foreach (var choice in choices.OrderBy(item => item.Position))
            {
                courtChoices.Add(choice.Key, choice.MatchIndex);
            }
        }
        return new GameWire.Game
        {
            Header = new GameWire.Header
            {
                Id = row.GameId,
                Name = cells.Read("name", row.NameCipher),
            },
            Data = new GameWire.Tournament
            {
                Teams = teams.OrderBy(item => item.Position)
                    .Select(item => ReadTeam(item, protector)).ToArray(),
                Matches = matches.OrderBy(item => item.Position)
                    .Select(item => ReadMatch(item, protector)).ToArray(),
                Courts = row.Courts,
                Duration = row.Duration,
                Minutes = row.Minutes,
                Change = row.Change,
                Score = row.Score,
                Stage = row.Stage,
                CourtChoices = courtChoices,
                Extra = ProtectedJson.Extras(cells, "extensions", row.ExtensionsCipher),
            },
            Roster = roster,
            Archived = row.Archived,
        };
    }

    internal static GameWire.Team ReadTeam(GameTeamRow row, RowProtector protector)
    {
        var cells = protector.For(GameTeamRow.Scope(row.RowId));
        return new GameWire.Team
        {
            TeamId = cells.Optional("team-id", row.TeamIdCipher),
            Name = cells.Read("name", row.NameCipher),
            Members = ProtectedJson.Open<GameWire.Student[]>(cells, "members", row.MembersCipher),
            Color = row.Color,
            Extra = ProtectedJson.Extras(cells, "extensions", row.ExtensionsCipher),
        };
    }

    internal static GameWire.Fixture ReadMatch(GameMatchRow row, RowProtector protector)
    {
        var cells = protector.For(GameMatchRow.Scope(row.RowId));
        return new GameWire.Fixture
        {
            A = row.A,
            B = row.B,
            Slot = row.Slot,
            Court = row.Court,
            Score = ProtectedJson.Open<long[]>(cells, "score", row.ScoreCipher),
            Clock = new GameWire.Clock
            {
                Seconds = row.ClockSeconds,
                Left = row.ClockLeft,
                Ends = row.ClockEnds,
                Extra = ProtectedJson.Extras(cells, "clock-extensions", row.ClockExtensionsCipher),
            },
            Done = row.Done,
            Started = row.Started,
            ResumeOnSession = row.ResumeOnSession,
            Teams = row.TeamsCipher is null ? null :
                ProtectedJson.Open<GameWire.Team[]>(cells, "teams", row.TeamsCipher),
            Extra = ProtectedJson.Extras(cells, "extensions", row.ExtensionsCipher),
        };
    }

    internal static bool SameValue<T>(T left, T right)
    {
        var leftJson = JsonSerializer.SerializeToElement(left, GamesJson.Options);
        var rightJson = JsonSerializer.SerializeToElement(right, GamesJson.Options);
        return WireParser.JsonEquals(leftJson, rightJson);
    }
}
