using System.Net;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.HttpOverrides;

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

        services.AddCors(options => options.AddDefaultPolicy(policy => policy.WithOrigins(webOrigin)
            .AllowCredentials().WithMethods("GET", "POST", "DELETE").WithHeaders(CsrfHeader, "Content-Type")));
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
        app.Use(async (context, next) =>
        {
            var request = context.Request;
            if (!HttpMethods.IsGet(request.Method) && !HttpMethods.IsHead(request.Method) &&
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
