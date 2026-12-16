namespace Klasownia.Api;

/// <summary>
/// Per-workspace write limits. Keep the original protocol ceilings for decoding and hashing
/// so lowering a limit cannot prevent a committed request from replaying its receipt.
/// </summary>
internal sealed record SyncLimits(int WorkspaceBytes, int DocumentBytes, int Devices)
{
    internal const int MaxWorkspaceBytes = 100 * 1024 * 1024;
    internal const int MaxDocumentBytes = 5 * 1024 * 1024;
    private const int MaxDevices = 20;

    public static SyncLimits Read(IConfiguration configuration)
    {
        var workspace = ReadLimit(nameof(WorkspaceBytes), 1, MaxWorkspaceBytes);
        var document = ReadLimit(nameof(DocumentBytes), 1, MaxDocumentBytes);
        if (document > workspace)
        {
            throw new InvalidOperationException("SyncLimits:DocumentBytes cannot exceed SyncLimits:WorkspaceBytes.");
        }
        // First pairing needs a slot for both the approver and the requesting browser.
        return new(workspace, document, ReadLimit(nameof(Devices), 2, MaxDevices));

        int ReadLimit(string name, int min, int max)
        {
            var key = $"SyncLimits:{name}";
            if (configuration[key] is not { } text)
            {
                return max;
            }
            if (!int.TryParse(text, out var value) || value < min || value > max)
            {
                throw new InvalidOperationException($"{key} must be an integer between {min} and {max}.");
            }
            return value;
        }
    }
}
