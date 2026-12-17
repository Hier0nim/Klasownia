namespace Klasownia.Api.Auth;

internal sealed class DeviceSession
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public string? ProtectedName { get; set; }
    /// <summary>A paired device waits for the first upload. Once seeded, all devices have equal access.</summary>
    public bool IsPaired { get; init; }
    public Guid WorkspaceId { get; init; }
    public DateTimeOffset CreatedAt { get; init; } = DateTimeOffset.UtcNow;
}
