using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api.Auth;

[Index(nameof(CodeHash), IsUnique = true)]
[Index(nameof(RequesterHash), IsUnique = true)]
internal sealed class Pairing
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public required byte[] CodeHash { get; init; }
    public required byte[] RequesterHash { get; init; }
    public required DateTime ExpiresUtc { get; init; }
    public Guid? ApprovedById { get; set; }
    public DeviceSession? ApprovedBy { get; set; }
}
