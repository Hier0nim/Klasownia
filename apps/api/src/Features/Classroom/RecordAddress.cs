using System.Text.Json.Serialization;

namespace Klasownia.Api.Classroom;

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(Scope), "scope")]
[JsonDerivedType(typeof(Lifecycle), "lifecycle")]
[JsonDerivedType(typeof(Name), "name")]
[JsonDerivedType(typeof(Membership), "membership")]
[JsonDerivedType(typeof(Order), "order")]
[JsonDerivedType(typeof(Session), "session")]
[JsonDerivedType(typeof(Draw), "draw")]
[JsonDerivedType(typeof(Division), "division")]
[JsonDerivedType(typeof(Profile), "profile")]
[JsonDerivedType(typeof(Quick), "quick")]
[JsonDerivedType(typeof(Arrangement), "arrangement")]
[JsonDerivedType(typeof(Game), "game")]
[JsonDerivedType(typeof(Cabinet), "cabinet")]
[JsonDerivedType(typeof(Play), "play")]
[JsonDerivedType(typeof(Schedule), "schedule")]
[JsonDerivedType(typeof(Occupancy), "occupancy")]
[JsonDerivedType(typeof(Score), "score")]
[JsonDerivedType(typeof(Timer), "timer")]
internal abstract record RecordAddress
{
    internal sealed record Scope(string GroupId) : RecordAddress;
    internal sealed record Lifecycle(string GroupId) : RecordAddress;
    internal sealed record Name(string GroupId) : RecordAddress;
    internal sealed record Membership(string GroupId) : RecordAddress;
    internal sealed record Order(string GroupId) : RecordAddress;
    internal sealed record Session(string GroupId) : RecordAddress;
    internal sealed record Draw(string GroupId) : RecordAddress;
    internal sealed record Division(string GroupId) : RecordAddress;
    internal sealed record Profile(string GroupId, string ParticipantId) : RecordAddress;
    internal sealed record Quick(string Tool) : RecordAddress;
    internal sealed record Arrangement(string ArrangementId) : RecordAddress;
    internal sealed record Game(string GameId) : RecordAddress;
    internal sealed record Cabinet(string CabinetId) : RecordAddress;
    internal sealed record Play(string TournamentId) : RecordAddress;
    internal sealed record Schedule(string TournamentId) : RecordAddress;
    internal sealed record Occupancy(string TournamentId) : RecordAddress;
    internal sealed record Score(string TournamentId, string MatchId) : RecordAddress;
    internal sealed record Timer : RecordAddress;

    internal static string Uuid(string value) =>
        Guid.TryParseExact(value, "D", out var id) && id.ToString("D") == value ? value : throw new InvalidEditException();

    internal Target Key() => this switch
    {
        Scope x => new("scope", Uuid(x.GroupId)),
        Lifecycle x => new("lifecycle", Uuid(x.GroupId)),
        Name x => new("name", Uuid(x.GroupId)),
        Membership x => new("membership", Uuid(x.GroupId)),
        Order x => new("order", Uuid(x.GroupId)),
        Session x => new("session", Uuid(x.GroupId)),
        Draw x => new("draw", Uuid(x.GroupId)),
        Division x => new("division", Uuid(x.GroupId)),
        Profile x => new("profile", Uuid(x.GroupId), Uuid(x.ParticipantId)),
        Quick x when x.Tool is "losik" or "sklady" or "gramy" or "ocenomat" => new("quick", x.Tool),
        Arrangement x => new("arrangement", Uuid(x.ArrangementId)),
        Game x when x.GameId is { Length: > 0 and <= 128 } => new("game", x.GameId),
        Cabinet x when x.CabinetId is { Length: > 0 and <= 128 } => new("cabinet", x.CabinetId),
        Play x => new("play", Uuid(x.TournamentId)),
        Schedule x => new("schedule", Uuid(x.TournamentId)),
        Occupancy x => new("occupancy", Uuid(x.TournamentId)),
        Score x => new("score", Uuid(x.TournamentId), Uuid(x.MatchId)),
        Timer => new("timer"),
        _ => throw new InvalidEditException(),
    };

    internal static RecordAddress From(Target key) => key.Kind switch
    {
        "scope" => new Scope(key.Id),
        "lifecycle" => new Lifecycle(key.Id),
        "name" => new Name(key.Id),
        "membership" => new Membership(key.Id),
        "order" => new Order(key.Id),
        "session" => new Session(key.Id),
        "draw" => new Draw(key.Id),
        "division" => new Division(key.Id),
        "profile" => new Profile(key.Id, key.Child),
        "quick" => new Quick(key.Id),
        "arrangement" => new Arrangement(key.Id),
        "game" => new Game(key.Id),
        "cabinet" => new Cabinet(key.Id),
        "play" => new Play(key.Id),
        "schedule" => new Schedule(key.Id),
        "occupancy" => new Occupancy(key.Id),
        "score" => new Score(key.Id, key.Child),
        "timer" => new Timer(),
        _ => throw new InvalidOperationException(),
    };
}
