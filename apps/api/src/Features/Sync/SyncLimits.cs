namespace Klasownia.Api.Sync;

/// <summary>Maximum active devices per workspace. Pairing needs at least two slots.</summary>
internal sealed record SyncLimits(int Devices)
{
    public static SyncLimits Read(IConfiguration configuration)
    {
        const string key = "SyncLimits:Devices";
        if (configuration[key] is not { } text)
        {
            return new(20);
        }
        if (!int.TryParse(text, out var value) || value is < 2 or > 20)
        {
            throw new InvalidOperationException($"{key} must be an integer between 2 and 20.");
        }
        return new(value);
    }
}
