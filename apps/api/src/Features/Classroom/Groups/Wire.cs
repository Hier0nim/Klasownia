using System.Text.Json;
using System.Text.Json.Serialization;

namespace Klasownia.Api.Classroom;

internal static class GroupWire
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);

    private sealed record ScopeDto(
        string Scope,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] string? Tool);

    private sealed record LifecycleDto(string State);

    private sealed record NameDto(
        [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] string? Name);

    private sealed record MembershipDto(Guid[] ParticipantIds);

    private sealed record OrderDto(Guid[] ParticipantIds);

    private sealed record SessionDto(Guid[] AbsentIds, Guid[] GuestIds);

    private sealed record ProfileDto(string DisplayName, long Label, bool Guest);

    private sealed record QuickDto(
        [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] Guid? GroupId);

    private sealed record DrawEmptyDto(string Status);

    private sealed record DrawRealizedDto(
        string Status,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] Guid? WinnerId,
        Guid[] Queue,
        int NoRepeat,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Mode,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid[]? Served,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] CapturedDto[]? Captured,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid[]? DrawnIds);

    private sealed record DivisionEmptyDto(
        string Status,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Mode,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Count,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Size);

    private sealed record DivisionRealizedDto(
        string Status,
        string Mode,
        int Value,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Count,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Size,
        TeamDto[] Teams,
        Guid[] Pins,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] CapturedDto[]? Captured);

    private sealed record TeamDto(
        Guid TeamId,
        Guid[] ParticipantIds,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Name,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Color);

    private sealed record CapturedDto(
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Guest,
        Guid ParticipantId,
        string DisplayName,
        long Label);

    private sealed record ArrangementDto(string Name, Guid SourceGroupId, object Division, PersonDto[] People);

    private sealed record PersonDto(Guid ParticipantId, string DisplayName, long Label, bool Guest);

    private static CapturedDto ToCaptured(CapturedValue value) =>
        new(value.Guest, value.ParticipantId, value.DisplayName, value.Label);

    private static object ToDivision(DivisionValue value) => value.Realized
        ? new DivisionRealizedDto(
            "realized", value.Mode!, value.Value!.Value, value.Count, value.Size,
            value.Teams.Select(t => new TeamDto(t.TeamId, t.ParticipantIds, t.Name, t.Color)).ToArray(),
            value.Pins,
            value.Captured?.Select(ToCaptured).ToArray())
        : new DivisionEmptyDto("empty", value.Mode, value.Count, value.Size);

    internal static JsonElement Serialize(string kind, object value)
    {
        object dto = kind switch
        {
            GroupTargets.Scope => new ScopeDto(((ScopeValue)value).Scope, ((ScopeValue)value).Tool),
            GroupTargets.Lifecycle => new LifecycleDto(((LifecycleValue)value).State),
            GroupTargets.Name => new NameDto(((NameValue)value).Name),
            GroupTargets.Membership => new MembershipDto(((MembershipValue)value).ParticipantIds),
            GroupTargets.Order => new OrderDto(((OrderValue)value).ParticipantIds),
            GroupTargets.Session => new SessionDto(
                ((SessionValue)value).AbsentIds, ((SessionValue)value).GuestIds),
            GroupTargets.Profile => new ProfileDto(
                ((ProfileValue)value).DisplayName, ((ProfileValue)value).Label, ((ProfileValue)value).Guest),
            GroupTargets.Quick => new QuickDto(((QuickValue)value).GroupId),
            GroupTargets.Draw => ToDraw((DrawValue)value),
            GroupTargets.Division => ToDivision((DivisionValue)value),
            GroupTargets.Arrangement => ToArrangement((ArrangementValue)value),
            _ => throw new InvalidEditException(),
        };
        return JsonSerializer.SerializeToElement(dto, dto.GetType(), Options);
    }

    private static object ToDraw(DrawValue value) => value.Realized
        ? new DrawRealizedDto(
            "realized", value.WinnerId, value.Queue, value.NoRepeat, value.Mode,
            value.Served, value.Captured?.Select(ToCaptured).ToArray(), value.DrawnIds)
        : new DrawEmptyDto("empty");

    private static ArrangementDto ToArrangement(ArrangementValue value) =>
        new(value.Name, value.SourceGroupId, ToDivision(value.Division),
            value.People.Select(p => new PersonDto(
                p.ParticipantId, p.DisplayName, p.Label, p.Guest)).ToArray());
}
