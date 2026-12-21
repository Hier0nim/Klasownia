namespace Klasownia.Api;

/// <summary>Allocate once after validation, inside the workspace write transaction.</summary>
internal readonly record struct WriteStamp(long Revision, DateTime Utc)
{
    private const long MaxCounter = 9_007_199_254_740_991;

    internal static WriteStamp Advance(Workspace workspace, TimeProvider clock)
    {
        if (workspace.Cursor is < 0 or >= MaxCounter)
        {
            throw new InvalidOperationException("Cannot advance the workspace cursor within the safe integer range.");
        }
        return new WriteStamp(checked(++workspace.Cursor), clock.GetUtcNow().UtcDateTime);
    }

    internal RowAudit Created => new(Utc, Utc);
    internal RowAudit Updated(RowAudit audit) => audit with { UpdatedUtc = Utc };
    internal RowAudit Deleted(RowAudit audit) => audit with { UpdatedUtc = Utc, DeletedUtc = Utc };
}
