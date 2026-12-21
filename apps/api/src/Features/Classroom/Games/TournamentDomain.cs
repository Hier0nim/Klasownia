using System.Diagnostics.CodeAnalysis;

namespace Klasownia.Api.Classroom;

/// <summary>Mirror web tournament record rules over the guarded view plus staged mutations.</summary>
internal sealed class TournamentDomain
{
    private readonly IReadOnlyDictionary<Target, Mutation> _mutations;
    private readonly IReadOnlyDictionary<Target, object?> _changes;
    private readonly IReadOnlyDictionary<Target, object?> _current;
    private readonly IReadOnlySet<Target> _accessible;

    internal TournamentDomain(IReadOnlyDictionary<Target, Mutation> mutations,
        IReadOnlyDictionary<Target, object?> changes,
        IReadOnlyDictionary<Target, object?> current,
        IReadOnlySet<Target> accessible)
    {
        _mutations = mutations;
        _changes = changes;
        _current = current;
        _accessible = accessible;
    }

    internal void Validate()
    {
        CheckRequiredGuards();
        foreach (var (target, value) in _changes)
        {
            if (value is null)
            {
                continue;
            }
            if (target.Kind is "play" or "schedule" or "occupancy" or "score")
            {
                ValidateChange(target, value);
            }
        }
        ValidateFinalGraph();
    }

    private static Target Play(string id) => new("play", id);
    private static Target Schedule(string id) => new("schedule", id);
    private static Target Occupancy(string id) => new("occupancy", id);
    private static Target Score(string id, string matchId) => new("score", id, matchId);

    private static IEnumerable<Target> RequiredRefs(Target target)
    {
        switch (target.Kind)
        {
            case "schedule":
            case "occupancy":
                yield return Play(target.Id);
                break;
            case "score":
                yield return Play(target.Id);
                yield return Schedule(target.Id);
                yield return Occupancy(target.Id);
                break;
        }
    }

    private void CheckRequiredGuards()
    {
        var missing = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var target in _mutations.Keys)
        {
            foreach (var dependency in RequiredRefs(target))
            {
                if (_accessible.Contains(dependency))
                {
                    continue;
                }
                var key = Key(dependency) + " required by " + Key(target);
                if (seen.Add(key))
                {
                    missing.Add(key);
                }
            }
        }
        if (missing.Count > 0)
        {
            Invalid($"Missing mandatory read guard(s): {string.Join("; ", missing)}.");
        }
    }

    private void ValidateChange(Target target, object value)
    {
        var mutation = _mutations[target];
        var id = target.Id;
        if (target.Kind != "play" && mutation.Expected == "absent" && !AbsentPut(Play(id)))
        {
            Invalid(
                $"Late {target.Kind} initialization for {id} requires complete tournament initialization in one transaction.");
        }
        switch (target.Kind)
        {
            case "play":
                {
                    var finalPlay = RequireFinal<TournamentWire.Play>(target, "play");
                    if (finalPlay.State == "completed")
                    {
                        Invalid($"Completion for {id} requires a frozen result.");
                    }
                    if (Current<TournamentWire.Play>(target, "play")?.State == "completed")
                    {
                        Invalid($"Completed play lifecycle for {id} is terminal and cannot be reopened.");
                    }
                    if (mutation.Expected == "absent")
                    {
                        ValidateInitialization(id);
                    }
                    break;
                }
            case "schedule":
                {
                    if (mutation.Expected == "absent")
                    {
                        break;
                    }
                    var before = Current<TournamentWire.Schedule>(target, "schedule")?.MatchIds;
                    if (before is null)
                    {
                        Invalid($"Schedule update for {id} requires an existing schedule.");
                    }
                    var after = RequireFinal<TournamentWire.Schedule>(target, "schedule").MatchIds;
                    var matches = new HashSet<string>(after, StringComparer.Ordinal);
                    if (before.Length != after.Length || matches.Count != after.Length ||
                        before.Any(matchId => !matches.Contains(matchId)))
                    {
                        Invalid($"Established schedule match membership for {id} cannot change.");
                    }
                    break;
                }
            case "occupancy":
                {
                    var after = RequireFinal<TournamentWire.Occupancy>(target, "occupancy").SlotIndices;
                    if (!TournamentWireParser.ValidOccupancy(after))
                    {
                        Invalid($"Occupancy for {id} requires at least two distinct occupied slots.");
                    }
                    if (mutation.Expected == "absent")
                    {
                        break;
                    }
                    var before = Current<TournamentWire.Occupancy>(target, "occupancy")?.SlotIndices;
                    if (before is null)
                    {
                        Invalid($"Occupancy update for {id} requires an existing occupancy.");
                    }
                    if (before.Length != after.Length || !after.All(slot => before.Contains(slot)))
                    {
                        Invalid($"Occupied slot indices for {id} cannot change.");
                    }
                    break;
                }
            case "score":
                {
                    var score = RequireFinal<TournamentWire.Score>(target, "score");
                    if (mutation.Expected == "absent" && (score.Home != 0 || score.Away != 0))
                    {
                        Invalid(
                            $"Tournament initialization for {id} requires zero initial scores for {target.Child}.");
                    }
                    var previous = Current<TournamentWire.Play>(Play(id), "score");
                    if (previous is not null && previous.State != "open")
                    {
                        Invalid($"Score for {id} requires an existing open play lifecycle.");
                    }
                    if (RequireFinal<TournamentWire.Play>(Play(id), "tournament play").State != "open")
                    {
                        Invalid($"Score for {id} requires an open play lifecycle.");
                    }
                    if (!RequireFinal<TournamentWire.Schedule>(Schedule(id), "tournament schedule")
                            .MatchIds.Contains(target.Child, StringComparer.Ordinal))
                    {
                        Invalid(
                            $"Score for {id}/{target.Child} requires the match in the same tournament schedule.");
                    }
                    if (!TournamentWireParser.ValidOccupancy(
                            RequireFinal<TournamentWire.Occupancy>(Occupancy(id), "tournament occupancy")
                                .SlotIndices))
                    {
                        Invalid($"Score for {id}/{target.Child} requires valid occupancy.");
                    }
                    break;
                }
        }
    }

    private void ValidateInitialization(string id)
    {
        if (!AbsentPut(Schedule(id)))
        {
            Invalid($"Tournament initialization for {id} must create its schedule.");
        }
        if (!AbsentPut(Occupancy(id)))
        {
            Invalid($"Tournament initialization for {id} must create its occupancy.");
        }
        var matchIds = RequireFinal<TournamentWire.Schedule>(Schedule(id), "tournament schedule")
            .MatchIds;
        var slotIndices = RequireFinal<TournamentWire.Occupancy>(Occupancy(id),
            "tournament occupancy").SlotIndices;
        var matches = ValidateTournamentLayout(id, matchIds, slotIndices);
        foreach (var matchId in matches)
        {
            if (!AbsentPut(Score(id, matchId)))
            {
                Invalid($"Tournament initialization for {id} must create a matching score for {matchId}.");
            }
        }
        foreach (var target in _changes.Keys)
        {
            if (target.Kind == "score" && target.Id == id && !matches.Contains(target.Child))
            {
                Invalid($"Tournament initialization for {id} created a score outside its schedule.");
            }
        }
    }

    private static HashSet<string> ValidateTournamentLayout(string id, string[] matchIds,
        long[] slotIndices)
    {
        var matches = new HashSet<string>(matchIds, StringComparer.Ordinal);
        if (matches.Count != matchIds.Length)
        {
            Invalid($"Tournament initialization for {id} must list each schedule match once.");
        }
        if (!TournamentWireParser.ValidOccupancy(slotIndices))
        {
            Invalid($"Tournament initialization for {id} requires valid distinct occupied slots.");
        }
        return matches;
    }

    private void ValidateFinalGraph()
    {
        foreach (var (target, value) in _changes)
        {
            if (value is null)
            {
                continue;
            }
            foreach (var dependency in RequiredRefs(target))
            {
                if (Final(dependency, $"final graph for {Key(target)}") is null)
                {
                    Invalid($"Invalid final graph: {Key(target)} requires {Key(dependency)}.");
                }
            }
        }
    }

    private bool AbsentPut(Target target) =>
        _changes.TryGetValue(target, out var value) && value is not null &&
        _mutations.TryGetValue(target, out var mutation) && mutation.Expected == "absent";

    private T? Current<T>(Target target, string description) where T : class
    {
        RequireGuarded(target, description);
        return _current.TryGetValue(target, out var value) ? value as T : null;
    }

    private T RequireFinal<T>(Target target, string description) where T : class
    {
        var value = Final(target, description);
        if (value is T typed)
        {
            return typed;
        }
        Invalid(
            $"Domain validation requires a live {description} ({Key(target)}).");
        return null!;
    }

    private object? Final(Target target, string description)
    {
        RequireGuarded(target, description);
        return _changes.TryGetValue(target, out var value) ? value : CurrentValue(target);
    }

    private object? CurrentValue(Target target) =>
        _current.TryGetValue(target, out var value) ? value : null;

    private void RequireGuarded(Target target, string description)
    {
        if (!_accessible.Contains(target))
        {
            Invalid($"Missing mandatory read guard(s): {Key(target)} required for {description}.");
        }
    }

    private static string Key(Target target) => target.Kind switch
    {
        "score" => $"score:{target.Id}/{target.Child}",
        "game" => $"game:{target.Id}",
        _ => $"{target.Kind}:{target.Id}",
    };

    [DoesNotReturn]
    private static void Invalid(string message) => throw new InvalidEditException();
}
