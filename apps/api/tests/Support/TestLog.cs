using System.Collections.Concurrent;
using Microsoft.Extensions.Logging;

namespace Klasownia.Api.Tests.Support;

internal sealed class TestLog : ILoggerProvider, ILogger, ISupportExternalScope
{
    private IExternalScopeProvider? _scopes;
    public ConcurrentQueue<string> Messages { get; } = new();
    public event Action<string>? Logged;
    public ILogger CreateLogger(string categoryName) => this;
    public void Dispose() { }
    public void SetScopeProvider(IExternalScopeProvider scopeProvider) => _scopes = scopeProvider;
    public IDisposable? BeginScope<TState>(TState state) where TState : notnull => _scopes?.Push(state);
    public bool IsEnabled(LogLevel logLevel) => true;

    public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
        Func<TState, Exception?, string> formatter)
    {
        var message = formatter(state, exception) + exception;
        Messages.Enqueue(message);
        Capture(state);
        _scopes?.ForEachScope((scope, log) => log.Capture(scope), this);
        Logged?.Invoke(message);
    }

    private void Capture(object? state)
    {
        Messages.Enqueue(state?.ToString() ?? "");
        if (state is IEnumerable<KeyValuePair<string, object?>> fields)
        {
            foreach (var field in fields)
            {
                Messages.Enqueue(field.ToString());
            }
        }
    }
}
