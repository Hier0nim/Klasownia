namespace Klasownia.Api.Classroom;

/// <summary>Validate a complete replacement snapshot of tournament records like a native backup.</summary>
internal static class TournamentReplacement
{
    internal static void Validate(IReadOnlyDictionary<Target, object?> changes)
    {
        var consumed = new HashSet<Target>();
        foreach (var target in changes.Keys)
        {
            if (target.Kind != "play")
            {
                continue;
            }
            var id = target.Id;
            var play = Take<TournamentWire.Play>(changes, consumed, target);
            if (play.State == "completed")
            {
                throw new InvalidEditException();
            }
            var schedule = Take<TournamentWire.Schedule>(changes, consumed,
                new Target("schedule", id));
            var occupancy = Take<TournamentWire.Occupancy>(changes, consumed,
                new Target("occupancy", id));
            var matches = ValidateLayout(schedule.MatchIds, occupancy.SlotIndices);
            foreach (var matchId in matches)
            {
                _ = Take<TournamentWire.Score>(changes, consumed, new Target("score", id, matchId));
            }
        }
        if (changes.Keys.Any(target => !consumed.Contains(target)))
        {
            throw new InvalidEditException();
        }
    }

    private static T Take<T>(IReadOnlyDictionary<Target, object?> changes, HashSet<Target> consumed,
        Target target) where T : class
    {
        if (!changes.TryGetValue(target, out var value) || value is not T typed ||
            !consumed.Add(target))
        {
            throw new InvalidEditException();
        }
        return typed;
    }

    private static HashSet<string> ValidateLayout(string[] matchIds, long[] slotIndices)
    {
        var matches = new HashSet<string>(matchIds, StringComparer.Ordinal);
        if (matches.Count != matchIds.Length ||
            !TournamentWireParser.ValidOccupancy(slotIndices))
        {
            throw new InvalidEditException();
        }
        return matches;
    }
}
