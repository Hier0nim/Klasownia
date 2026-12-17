using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading.RateLimiting;
using Klasownia.Api.Sync.Live;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.SignalR;

namespace Klasownia.Api.Auth;

internal static class BrowserAccess
{
    private const string CsrfHeader = "X-CSRF-Token";
    internal const string CsrfCookie = "__Host-Klasownia-CSRF";

    public static void AddBrowserAccess(this IServiceCollection services, string webOrigin)
    {
        if (!Uri.TryCreate(webOrigin, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps ||
            uri.GetLeftPart(UriPartial.Authority) != webOrigin || uri.UserInfo.Length != 0)
        {
            throw new InvalidOperationException("WebOrigin must be an exact HTTPS origin without a path.");
        }

        services.AddCors(options =>
        {
            options.AddDefaultPolicy(policy => policy.WithOrigins(webOrigin).AllowCredentials()
                .WithMethods("GET", "POST", "DELETE").WithHeaders(CsrfHeader, "Content-Type")
                .WithExposedHeaders("Retry-After"));
            options.AddPolicy("live-negotiate", policy => policy.WithOrigins(webOrigin).AllowCredentials()
                .WithMethods("POST").WithHeaders(CsrfHeader, "Content-Type", "X-Requested-With", "X-SignalR-User-Agent"));
        });
        services.AddSingleton(TimeProvider.System);
        services.AddMemoryCache();
        services.AddRequestTimeouts(options => options.AddPolicy("sync", TimeSpan.FromMinutes(2)));
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.OnRejected = (rejection, _) =>
            {
                if (rejection.Lease.TryGetMetadata(MetadataName.RetryAfter, out var delay))
                {
                    SetRetryAfter(rejection.HttpContext.Response, delay);
                }
                return ValueTask.CompletedTask;
            };
            // Bound memory independently so a slow full upload cannot occupy the ordinary save slot.
            options.AddConcurrencyLimiter("sync-read", ConfigureTransfer);
            options.AddConcurrencyLimiter("sync-save", ConfigureTransfer);
            options.AddConcurrencyLimiter("sync-transfer", ConfigureTransfer);

            static void ConfigureTransfer(ConcurrencyLimiterOptions limiter)
            {
                limiter.PermitLimit = 1;
                limiter.QueueLimit = 20;
            }

            // The pairing code alone identifies a request, so a wrong guess can only be counted by source.
            options.AddPolicy("auth-write", context => AuthPartition(context, 5, context.GetEndpoint()));
            // Each email challenge also enforces its own five-guess limit.
            options.AddPolicy("email-verify", context => AuthPartition(context, 30));
            // Five browsers behind the same NAT can each poll every five seconds.
            options.AddPolicy("pairing-poll", context => AuthPartition(context, 120, context.GetEndpoint()));
        });
        services.AddScoped<DeviceSessions>();
        services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(options =>
        {
            options.Cookie = HostCookie("__Host-Klasownia");
            options.SlidingExpiration = false;
            options.Events.OnRedirectToLogin = context =>
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return Task.CompletedTask;
            };
            options.Events.OnValidatePrincipal = context =>
                context.HttpContext.RequestServices.GetRequiredService<DeviceSessions>().ValidateAsync(context);
        });
        services.AddAuthorization();
        services.AddAntiforgery(options =>
        {
            options.Cookie = HostCookie(CsrfCookie);
            options.HeaderName = CsrfHeader;
            options.SuppressReadingTokenFromFormBody = true;
        });
    }

    private static RateLimitPartition<(IPAddress?, Endpoint?)> AuthPartition(HttpContext context, int limit,
        Endpoint? endpoint = null)
    {
        var clock = context.RequestServices.GetRequiredService<TimeProvider>();
        return RateLimitPartition.Get((context.Connection.RemoteIpAddress, endpoint),
            _ => new AuthWindow(clock, limit));
    }

    internal static void SetRetryAfter(HttpResponse response, TimeSpan delay) =>
        response.Headers.RetryAfter = Math.Max(1, Math.Ceiling(delay.TotalSeconds)).ToString(CultureInfo.InvariantCulture);

    /// <summary>Bind anonymous sign-ins to the browser that passed the antiforgery check.</summary>
    internal static string BrowserKey(HttpContext context) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(context.Request.Cookies[CsrfCookie]!)));

    private static CookieBuilder HostCookie(string name) => new()
    {
        Name = name,
        Path = "/",
        SecurePolicy = CookieSecurePolicy.Always,
        HttpOnly = true,
        SameSite = SameSiteMode.Lax,
        IsEssential = true,
    };

    public static void UseBrowserAccess(this WebApplication app, string webOrigin)
    {
        if (app.Configuration["KnownProxy"] is { } proxy)
        {
            var options = new ForwardedHeadersOptions
            {
                ForwardedHeaders = ForwardedHeaders.XForwardedProto | ForwardedHeaders.XForwardedFor,
            };
            options.KnownIPNetworks.Clear();
            options.KnownProxies.Clear();
            options.KnownProxies.Add(IPAddress.Parse(proxy));
            app.UseForwardedHeaders(options);
        }

        // CORS alone hides responses but does not stop a request from changing state.
        app.Use(async (context, next) =>
        {
            var request = context.Request;
            if ((request.Headers.ContainsKey("Origin") && request.Headers.Origin != webOrigin) ||
                (!request.IsHttps && request.Path != "/api/health"))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return;
            }
            await next(context);
        });
        app.UseRouting();
        app.UseCors();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseWebSockets();
        app.Use(async (context, next) =>
        {
            var request = context.Request;
            var endpoint = context.GetEndpoint();
            if (endpoint?.Metadata.GetMetadata<HubMetadata>()?.HubType == typeof(SyncHub) &&
                endpoint.Metadata.GetMetadata<NegotiateMetadata>() is null)
            {
                // Browsers cannot set a CSRF header on the WebSocket GET or HTTP/2 CONNECT.
                // SignalR validates the token issued by the CSRF-protected negotiation.
                if (request.Headers.Origin != webOrigin || !context.WebSockets.IsWebSocketRequest ||
                    (!HttpMethods.IsGet(request.Method) && !HttpMethods.IsConnect(request.Method)) ||
                    request.Query["id"] is not { Count: 1 } id || string.IsNullOrWhiteSpace(id[0]))
                {
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    return;
                }
            }
            else if (!HttpMethods.IsGet(request.Method) && !HttpMethods.IsHead(request.Method) &&
                !HttpMethods.IsOptions(request.Method))
            {
                var antiforgery = context.RequestServices.GetRequiredService<IAntiforgery>();
                if (request.Headers.Origin != webOrigin || !await antiforgery.IsRequestValidAsync(context))
                {
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    return;
                }
            }
            await next(context);
        });
    }
}
