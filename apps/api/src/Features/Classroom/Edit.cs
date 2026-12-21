using System.Text.Json;

namespace Klasownia.Api.Classroom;

internal sealed record Target(string Kind, string Id = "", string Child = "");
internal sealed record Mutation(Target Target, string Expected, JsonElement? Value);

/// <summary>Guards include all writes. A null mutation value removes the record.</summary>
internal sealed record Edit(Guid WorkspaceId, Guid BatchId, bool Replacing,
    IReadOnlySet<Target> Guarded, IReadOnlyDictionary<Target, Mutation> Changes);

internal sealed class InvalidEditException : Exception;
internal sealed class StaleEditException : Exception;
