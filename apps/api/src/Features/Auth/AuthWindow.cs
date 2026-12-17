using System.Threading.RateLimiting;

namespace Klasownia.Api.Auth;

/// <summary>
/// .NET reports a full window on rejection. Rotate the non-queuing limiter on the same
/// monotonic deadline used for Retry-After. The framework owns and evicts each partition.
/// </summary>
internal sealed class AuthWindow(TimeProvider clock, int limit) : RateLimiter
{
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(2);
    private readonly long _origin = clock.GetTimestamp();
    private readonly Lock _gate = new();
    private TimeSpan _start;
    private FixedWindowRateLimiter _limiter = Create(limit);

    private static FixedWindowRateLimiter Create(int limit) => new(new FixedWindowRateLimiterOptions
    {
        Window = Window,
        PermitLimit = limit,
        AutoReplenishment = false,
    });

    public override TimeSpan? IdleDuration
    {
        get
        {
            lock (_gate)
            {
                var idle = clock.GetElapsedTime(_origin) - _start - Window;
                return idle < TimeSpan.Zero ? null : idle;
            }
        }
    }

    public override RateLimiterStatistics? GetStatistics()
    {
        lock (_gate)
        {
            return _limiter.GetStatistics();
        }
    }

    protected override RateLimitLease AttemptAcquireCore(int permitCount)
    {
        lock (_gate)
        {
            var now = clock.GetElapsedTime(_origin);
            if (now - _start >= Window)
            {
                _limiter.Dispose();
                _limiter = Create(limit);
                _start = now - TimeSpan.FromTicks(now.Ticks % Window.Ticks);
            }
            var lease = _limiter.AttemptAcquire(permitCount);
            if (!lease.IsAcquired && lease.TryGetMetadata(MetadataName.RetryAfter, out var delay))
            {
                lease.Dispose();
                return new Rejected(delay - (now - _start));
            }
            return lease;
        }
    }

    protected override ValueTask<RateLimitLease> AcquireAsyncCore(int permitCount, CancellationToken cancellationToken) =>
        new(AttemptAcquireCore(permitCount));

    protected override void Dispose(bool disposing)
    {
        lock (_gate)
        {
            _limiter.Dispose();
        }
        base.Dispose(disposing);
    }

    private sealed class Rejected(TimeSpan remaining) : RateLimitLease
    {
        public override bool IsAcquired => false;
        public override IEnumerable<string> MetadataNames => [MetadataName.RetryAfter.Name];

        public override bool TryGetMetadata(string metadataName, out object? metadata)
        {
            metadata = metadataName == MetadataName.RetryAfter.Name ? remaining : null;
            return metadata is not null;
        }
    }
}
