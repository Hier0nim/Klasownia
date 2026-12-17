using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Auth;

[Index(nameof(CodeHash), IsUnique = true)]
[Index(nameof(RequesterHash), IsUnique = true)]
[Index(nameof(RequestId), IsUnique = true)]
internal sealed class Pairing
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public string? ProtectedName { get; set; }
    public required byte[] CodeHash { get; init; }
    public required string OriginBrowser { get; init; }
    public Guid? OriginSessionId { get; init; }
    public Guid? OriginWorkspaceId { get; init; }
    public Guid? RequestId { get; set; }
    public string? RequesterBrowser { get; set; }
    public byte[]? RequesterHash { get; set; }
    public string? ProtectedComparison { get; set; }
    /// <summary>The invitation deadline until approval, then the deadline for consuming the grant.</summary>
    public required DateTime ExpiresUtc { get; set; }
    public Guid? ApprovedById { get; set; }
    public DeviceSession? ApprovedBy { get; set; }
}
