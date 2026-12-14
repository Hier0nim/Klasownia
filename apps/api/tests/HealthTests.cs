using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Klasownia.Api.Tests;

public sealed class HealthTests
{
    [Fact]
    public async Task HealthEndpointReturnsHealthyAsync()
    {
        await using var factory = new WebApplicationFactory<Program>();
        using var client = factory.CreateClient();

        var status = await client.GetStringAsync("/api/health", TestContext.Current.CancellationToken);

        Assert.Equal("Healthy", status);
    }
}
