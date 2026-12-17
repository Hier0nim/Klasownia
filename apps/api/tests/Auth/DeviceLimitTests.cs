using System.Net;
using Klasownia.Api.Tests.Support;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.PairingRequests;

namespace Klasownia.Api.Tests.Auth;

public sealed class DeviceLimitTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Theory]
    [InlineData("21")]
    [InlineData("1")]
    [InlineData("")]
    [InlineData("2.5")]
    public async Task InvalidDeviceLimitsStopStartupAsync(string value)
    {
        const string key = "SyncLimits:Devices";
        await using var factory = _app.Factory.WithWebHostBuilder(builder => builder.UseSetting(key, value));
        var error = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains(key, error.Message);
    }

    [Fact]
    public async Task ConfiguredDeviceLimitSerializesPairingAndAllowsRetryAfterRevocationAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        await using var factory = _app.TwoDeviceFactory();
        using var teacher = _app.Client(await _app.IssueAsync(id), factory: factory);
        using var first = _app.Client(factory: factory);
        using var second = _app.Client(factory: factory);
        var a = await RequestAsync(teacher, first);
        var b = await RequestAsync(teacher, second);
        await PostAsync(teacher, "approve", a.Body);
        await PostAsync(teacher, "approve", b.Body);
        var results = await Task.WhenAll(PairAsync(first, "complete", new { a.RequestId }),
            PairAsync(second, "complete", new { b.RequestId }));
        using var winner = Assert.Single(results, r => r.StatusCode == HttpStatusCode.NoContent);
        using var loser = Assert.Single(results, r => r.StatusCode == HttpStatusCode.Conflict);
        await AssertDeviceLimitAsync(loser, 2);
        using var third = _app.Client(factory: factory);
        var c = await RequestAsync(teacher, third);
        using var denied = await PairAsync(teacher, "approve", c.Body);
        await AssertDeviceLimitAsync(denied, 2);

        var paired = Assert.Single(await ListAsync(teacher), device => !device.IsCurrent);
        teacher.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(teacher));
        using var revoke = await teacher.DeleteAsync($"{Devices}/{paired.Id}", Token);
        Assert.Equal(HttpStatusCode.NoContent, revoke.StatusCode);
        var (browser, review) = loser == results[0] ? (first, a) : (second, b);
        await PostAsync(browser, "complete", new { review.RequestId });
        Assert.Equal(2, (await ListAsync(teacher)).Length);
    }
}
