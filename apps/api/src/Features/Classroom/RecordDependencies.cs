namespace Klasownia.Api.Classroom;

/// <summary>Group record kinds that must be guarded and stay present in the final graph for a change.</summary>
internal static class RecordDependencies
{
    internal static string[] For(string kind) => kind switch
    {
        "scope" => ["lifecycle"],
        "lifecycle" => ["scope"],
        "name" or "membership" => ["scope", "lifecycle"],
        "order" or "profile" or "session" => ["scope", "lifecycle", "membership"],
        "draw" or "division" => ["scope", "lifecycle", "membership", "order", "session"],
        _ => [],
    };
}
