using System.Net;
using System.Net.Http.Json;
using System.Text;
using Klasownia.Api.Tests.Support;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Timeouts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.ClassRequests;
using static Klasownia.Api.Tests.Support.SaveData;
using static Klasownia.Api.Tests.Support.SyncRequests;

namespace Klasownia.Api.Tests.Sync;

public sealed class TransferLimitsTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    private sealed class StalledUpload : MemoryStream
    {
        public TaskCompletionSource<CancellationToken> Reading { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            Reading.TrySetResult(cancellationToken);
            await Task.Delay(Timeout.Infinite, cancellationToken);
            return 0;
        }
    }

    private Task<HttpContext> HoldUploadAsync(Guid device, StalledUpload body, CookieContainer cookies, string csrf,
        CancellationToken cancellationToken) => _app.Factory.Server.SendAsync(context =>
    {
        var request = context.Request;
        request.Method = "POST";
        request.Path = Upload;
        request.QueryString = new QueryString($"?deviceId={device}");
        request.Scheme = ApiOrigin.Scheme;
        request.Host = new HostString(ApiOrigin.Host);
        request.Headers.Origin = WebOrigin;
        request.Headers.Cookie = cookies.GetCookieHeader(ApiOrigin);
        request.Headers[CsrfHeader] = csrf;
        request.ContentType = "application/json";
        request.Body = body;
    }, cancellationToken);

    [Fact]
    public async Task StalledUploadAllowsUnrelatedSaveAndQueuedRequestCanTimeOutAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        var other = await _app.CreateWorkspaceAsync();
        using var writer = await _app.SyncClientAsync(other);
        var writerId = await InitializeTeachingAsync(writer, other);
        var cookies = new CookieContainer();
        using var client = _app.Client(await _app.IssueAsync(id), cookies);
        var csrf = await CsrfAsync(client);
        client.DefaultRequestHeaders.Add(CsrfHeader, csrf);
        var upload = TeachingData(id);
        using var stalled = new StalledUpload();
        using var disconnect = CancellationTokenSource.CreateLinkedTokenSource(Token);
        var held = HoldUploadAsync(await DeviceIdAsync(client), stalled, cookies, csrf, disconnect.Token);
        try
        {
            await stalled.Reading.Task.WaitAsync(TimeSpan.FromSeconds(5), Token);
            var save = await SyncJsonAsync(PostClassAsync(writer, ClassBody(other, writerId, Guid.NewGuid())))
                .WaitAsync(TimeSpan.FromSeconds(5), Token);
            Assert.Equal(2, save.GetProperty("cursor").GetInt64());
            var options = _app.Factory.Services.GetRequiredService<IOptionsMonitor<RequestTimeoutOptions>>().CurrentValue;
            var original = options.Policies["sync"];
            options.AddPolicy("sync", TimeSpan.FromMilliseconds(250));
            using var queued = await client.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(client)), upload, Token).WaitAsync(TimeSpan.FromSeconds(5), Token);
            Assert.Equal(HttpStatusCode.GatewayTimeout, queued.StatusCode);
            Assert.False(held.IsCompleted);
            options.AddPolicy("sync", original);
        }
        finally
        {
            await disconnect.CancelAsync();
        }
        await held.WaitAsync(TimeSpan.FromSeconds(5), Token);
        Assert.True((await stalled.Reading.Task).IsCancellationRequested);
        var accepted = await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(client)), upload, Token));
        Assert.Equal(1, accepted.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task ActiveUploadTimeoutReleasesPermitWithoutChangingWorkspaceAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        var cookies = new CookieContainer();
        using var client = _app.Client(await _app.IssueAsync(id), cookies);
        var csrf = await CsrfAsync(client);
        client.DefaultRequestHeaders.Add(CsrfHeader, csrf);
        var options = _app.Factory.Services.GetRequiredService<IOptionsMonitor<RequestTimeoutOptions>>().CurrentValue;
        var original = options.Policies["sync"];
        options.AddPolicy("sync", TimeSpan.FromMilliseconds(250));
        using var body = new StalledUpload();
        var timedOut = await HoldUploadAsync(await DeviceIdAsync(client), body, cookies, csrf, Token).WaitAsync(TimeSpan.FromSeconds(5), Token);
        Assert.True(body.Reading.Task.IsCompleted);
        Assert.Equal(StatusCodes.Status504GatewayTimeout, timedOut.Response.StatusCode);
        options.AddPolicy("sync", original);
        var accepted = await SyncJsonAsync(client.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(client)), TeachingData(id), Token));
        Assert.Equal(1, accepted.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task DeclaredTransferLengthAboveWireLimitIsRejectedAsync()
    {
        using var client = await _app.SyncClientAsync(await _app.CreateWorkspaceAsync());
        const int limit = 616 * 1024 * 1024;
        using var body = new StringContent("{}", Encoding.UTF8, "application/json");
        body.Headers.ContentLength = limit + 1;
        await AssertSizeErrorAsync(client.PostAsync(Transfer(Upload, await DeviceIdAsync(client)), body, Token), "requestTooLarge", limit);
    }

    [Fact]
    public async Task UnfinishedOversizedStringIsRejectedBeforeDeserializationCompletesAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var prefix = "{\"documents\":[{\"contents\":\""u8;
        var bytes = new byte[prefix.Length + 6 * FiveMiB + 1];
        prefix.CopyTo(bytes);
        for (var i = prefix.Length; i < bytes.Length; i += 2)
        {
            bytes[i] = (byte)'\\';
            if (i + 1 < bytes.Length)
            {
                bytes[i + 1] = (byte)'"';
            }
        }
        using var body = new ByteArrayContent(bytes);
        body.Headers.ContentType = new("application/json");
        await AssertSizeErrorAsync(client.PostAsync(Transfer(Restore, await DeviceIdAsync(client)), body, Token), "tokenTooLarge", 6 * FiveMiB);
        var head = await SyncJsonAsync(client.GetAsync(SyncPath, Token));
        Assert.Equal(0, head.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task OversizedDecodedContentsAreRejectedAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var set = TeachingData(id);
        set.Documents[1] = new("timer", new string('a', FiveMiB - 1) + "ę");
        await AssertSizeErrorAsync(client.PostAsJsonAsync(Transfer(Upload, await DeviceIdAsync(client)), set, Token), "entryTooLarge", FiveMiB);
    }

    [Fact]
    public async Task TeachingRestoreAtOneHundredMiBRejectsOneExtraByteAndReplacesPopulatedSaveAsync()
    {
        var id = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(id);
        var device = Assert.Single(await ListAsync(client)).Id;
        var request = TeachingData(id, classes: 20);
        var small = request.Documents.Where(d => !d.Key.StartsWith("class:", StringComparison.Ordinal)).ToArray();
        var reserve = small.Sum(d => System.Text.Encoding.UTF8.GetByteCount(d.Contents));
        var documents = request.Documents.Where(d => d.Key.StartsWith("class:", StringComparison.Ordinal)).Select((d, index) =>
        {
            var template = $$"""{"id":"{{d.Key[6..]}}","name":"","students":[]}""";
            var length = FiveMiB - template.Length - (index == 0 ? reserve : 0);
            return d with { Contents = template.Replace("\"name\":\"\"", "\"name\":\"" + new string('a', length) + "\"") };
        });
        var large = request with { Documents = [.. small, .. documents] };
        var url = Transfer(Restore, device);
        await SyncJsonAsync(client.PostAsJsonAsync(url, large, Token));
        var over = large with { BaseCursor = 1, Generation = 1, MutationId = Guid.NewGuid(), Documents = [.. large.Documents] };
        over.Documents[0] = over.Documents[0] with { Contents = over.Documents[0].Contents + " " };
        await AssertSizeErrorAsync(client.PostAsJsonAsync(url, over, Token), "transferTooLarge", 100 * 1024 * 1024);
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(20, await db.Classes.CountAsync(Token));
        Assert.Equal(1, await db.MutationReceipts.CountAsync(Token));
        var next = TeachingData(id, 1) with { Generation = 1, MutationId = over.MutationId };
        var result = await SyncJsonAsync(client.PostAsJsonAsync(url, next, Token));
        Assert.Equal(2, result.GetProperty("generation").GetInt64());
        Assert.False(await db.Classes.AnyAsync(Token));
        using var process = System.Diagnostics.Process.GetCurrentProcess();
        TestContext.Current.TestOutputHelper?.WriteLine($"Test host peak working set including synthetic client: {process.PeakWorkingSet64} bytes");
    }
}
