using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Logging;

namespace Klasownia.Api.Tests;

internal sealed class ApiFactory(string connectionString, string keysPath, TestLog? log = null) : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("ConnectionStrings:Klasownia", connectionString);
        builder.UseSetting("DataProtection:KeysPath", keysPath);
        if (log is not null)
        {
            builder.ConfigureLogging(logging => logging.AddProvider(log));
        }
    }
}
