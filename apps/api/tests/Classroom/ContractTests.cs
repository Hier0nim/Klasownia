using System.Text.Json;
using Klasownia.Api.Tests.Support;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;

namespace Klasownia.Api.Tests.Classroom;

public sealed class ContractTests
{
    [Fact]
    public async Task ClassroomContractContainsOnlyClassroomEndpoints()
    {
        await using var api = new TestApi();
        using var factory = api.Factory.WithWebHostBuilder(builder => builder.UseSetting("environment", "Contract"));
        using var client = api.Client(factory: factory);
        var text = await client.GetStringAsync("/openapi/classroom.json", Token);
        using var document = JsonDocument.Parse(text);
        var paths = document.RootElement.GetProperty("paths");
        Assert.Equal(4, paths.EnumerateObject().Count());
        Assert.All(paths.EnumerateObject(), path => Assert.StartsWith("/api/sync", path.Name));
        if (Environment.GetEnvironmentVariable("KLASOWNIA_CONTRACT_OUTPUT") is { } output)
        {
            await File.WriteAllTextAsync(output, text, Token);
        }
    }
}
