using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Klasownia.Api.Tests;

internal sealed class ApiFactory(string connectionString, string keysPath, TestLog? log = null,
    TimeProvider? clock = null) : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("ConnectionStrings:Klasownia", connectionString);
        builder.UseSetting("DataProtection:KeysPath", keysPath);
        if (clock is not null)
        {
            builder.ConfigureServices(services => services.AddSingleton(clock));
        }
        if (log is not null)
        {
            builder.ConfigureLogging(logging => logging.AddProvider(log));
        }
    }
}
