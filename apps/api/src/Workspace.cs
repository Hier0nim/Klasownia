namespace Klasownia.Api;

internal sealed class Workspace
{
    public Guid Id { get; set; }
    public long Generation { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}
