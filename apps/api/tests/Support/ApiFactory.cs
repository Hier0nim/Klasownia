using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Http;
using Microsoft.Extensions.Logging;

namespace Klasownia.Api.Tests.Support;

internal sealed class ApiFactory(string connectionString, string keysPath, TestLog? log = null,
    TimeProvider? clock = null) : WebApplicationFactory<Program>
{
    public BrevoTransport Mail { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("ConnectionStrings:Klasownia", connectionString);
        builder.UseSetting("DataProtection:KeysPath", keysPath);
        builder.UseSetting("Brevo:ApiKey", BrevoTransport.Key);
        builder.UseSetting("Brevo:SenderEmail", BrevoTransport.Sender);
        // No factory-created client in the API tests may reach a network transport.
        builder.ConfigureServices(services => services.PostConfigureAll<HttpClientFactoryOptions>(options =>
            options.HttpMessageHandlerBuilderActions.Add(handler => handler.PrimaryHandler = Mail)));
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
