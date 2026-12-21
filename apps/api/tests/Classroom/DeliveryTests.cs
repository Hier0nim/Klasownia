using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Klasownia.Api.Tests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;

namespace Klasownia.Api.Tests.Classroom;

public sealed class DeliveryTests
{
    private const string Replace = "/api/sync/replace";
    private const string Write = "/api/sync/write";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private static object Timer(int workMs) => new
    {
        status = "stopped",
        settings = new { mode = "single", workMs, restMs = 0, count = 1, sound = true },
    };

    private static object[] Records() =>
    [
        new { target = new { kind = "timer" }, value = Timer(60000) },
        .. new[] { "losik", "sklady", "gramy", "ocenomat" }.Select(tool =>
            new { target = new { kind = "quick", tool }, value = new { groupId = (string?)null } }),
    ];

    private static object Upload(Guid workspaceId, Guid generation = default, long cursor = 0) =>
        new { workspaceId, generation, batchId = Guid.NewGuid(), cursor, records = Records() };

    private static object[] Class(Guid groupId, Guid first, Guid second)
    {
        var participantIds = new[] { first, second };
        object Slot(string kind, object value) => new { target = new { groupId, kind }, value };
        return
        [
            .. Records(),
            Slot("scope", new { scope = "class", tool = (string?)null }),
            Slot("lifecycle", new { state = "active" }),
            Slot("name", new { name = "Confidential Class 7" }),
            Slot("membership", new { participantIds }),
            Slot("order", new { participantIds }),
            Slot("session", new { absentIds = Array.Empty<Guid>(), guestIds = Array.Empty<Guid>() }),
            Slot("draw", new { status = "empty" }),
            Slot("division", new { status = "empty" }),
            .. participantIds.Select((participantId, index) => new
            {
                target = new { kind = "profile", groupId, participantId },
                value = new { displayName = $"Sensitive Pupil {index}", label = index + 1, guest = false },
            }),
        ];
    }

    [Fact]
    public async Task PupilEditsHaveIndependentVersionsAndPrivateNames()
    {
        await using var api = new TestApi();
        var id = await api.CreateWorkspaceAsync();
        // SQLite can checkpoint and remove the WAL when the last connection closes.
        await using var scope = api.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.Database.OpenConnectionAsync(Token);
        await db.Workspaces.AsNoTracking().AnyAsync(Token);
        using var first = await api.SyncClientAsync(id);
        using var second = await api.SyncClientAsync(id);
        var groupId = Guid.NewGuid();
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        var upload = new
        {
            workspaceId = id,
            generation = Guid.Empty,
            batchId = Guid.NewGuid(),
            cursor = 0,
            records = Class(groupId, a, b),
        };
        var start = await SaveAsync(first, Replace, upload);
        object Rename(Guid participantId, int label, bool guarded = true) => new
        {
            workspaceId = id,
            start.Generation,
            batchId = Guid.NewGuid(),
            guards = new[] { "scope", "lifecycle", "membership" }.Take(guarded ? 3 : 2)
                .Select(kind => new { target = new { kind, groupId }, expected = start.BatchId }),
            changes = new[]
            {
                new
                {
                    op = "put",
                    target = new { kind = "profile", groupId, participantId },
                    expected = start.BatchId,
                    value = new { displayName = $"Private Name {label}", label, guest = false },
                },
            },
        };
        using var missing = await first.PostAsJsonAsync(Write, Rename(a, 1, false), Token);
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);
        await Task.WhenAll(SaveAsync(first, Write, Rename(a, 1)), SaveAsync(second, Write, Rename(b, 2)));
        var pull = await first.GetFromJsonAsync<JsonElement>(
            $"/api/sync/pull?workspaceId={id}&generation={start.Generation}&cursor=1", Token);
        var rows = pull.GetProperty("records").EnumerateArray().ToArray();
        Assert.Equal(2, rows.Length);
        Assert.NotEqual(rows[0].GetProperty("version").GetGuid(), rows[1].GetProperty("version").GetGuid());
        Assert.Equal(["Private Name 1", "Private Name 2"], rows.Select(x =>
            x.GetProperty("value").GetProperty("displayName").GetString()!).Order().ToArray());
        var file = db.Database.GetDbConnection().DataSource;
        Assert.True(new FileInfo(file + "-wal").Length > 0);
        foreach (var name in new[] { "Private Name", "Sensitive Pupil", "Confidential Class" })
        {
            Assert.DoesNotContain(api.Log.Messages, line => line.Contains(name, StringComparison.Ordinal));
            foreach (var path in new[] { file, file + "-wal" })
            {
                var bytes = await File.ReadAllBytesAsync(path, Token);
                Assert.Equal(-1, bytes.AsSpan().IndexOf(Encoding.UTF8.GetBytes(name)));
                Assert.Equal(-1, bytes.AsSpan().IndexOf(Encoding.Unicode.GetBytes(name)));
            }
        }
    }

    private static object SetTimer(Receipt previous, int workMs) => new
    {
        previous.WorkspaceId,
        previous.Generation,
        batchId = Guid.NewGuid(),
        guards = Array.Empty<object>(),
        changes = new[] { new { op = "put", target = new { kind = "timer" }, expected = previous.BatchId, value = Timer(workMs) } },
    };

    private sealed record Receipt(Guid WorkspaceId, Guid Generation, Guid BatchId, long Cursor);

    private static async Task<Receipt> SaveAsync(HttpClient client, string path, object input)
    {
        using var response = await client.PostAsJsonAsync(path, input, Token);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<Receipt>(Token))!;
    }

    [Fact]
    public async Task IsolatedRestoreReadsTheSavedRosterAndReceiptsWithoutLaterEdits()
    {
        await using var source = new TestApi();
        await using var restored = new TestApi();
        var id = await source.CreateWorkspaceAsync();
        var upload = new
        {
            workspaceId = id,
            generation = Guid.Empty,
            batchId = Guid.NewGuid(),
            cursor = 0,
            records = Class(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid()),
        };
        using var origin = await source.SyncClientAsync(id);
        var initial = await SaveAsync(origin, Replace, upload);
        var path = $"/api/sync/pull?workspaceId={id}&cursor=0";
        var expected = await origin.GetFromJsonAsync<JsonElement>(path, Token);
        await source.CopyToAsync(restored);
        using var writer = await source.SyncClientAsync(id);
        var replacement = await SaveAsync(writer, Replace, Upload(id, initial.Generation, initial.Cursor));
        Assert.NotEqual(initial.Generation, replacement.Generation);
        using var recovered = await restored.SyncClientAsync(id);
        Assert.Equal(initial, await SaveAsync(recovered, Replace, upload));
        var actual = await recovered.GetFromJsonAsync<JsonElement>(path, Token);
        Assert.True(JsonElement.DeepEquals(expected, actual));
        Assert.Contains("Sensitive Pupil 1", actual.GetRawText());
    }

    [Fact]
    public async Task LostReplyReplaysOriginalReceiptWithoutAdvancingTheCompletePull()
    {
        await using var api = new TestApi();
        var id = await api.CreateWorkspaceAsync();
        using var first = await api.SyncClientAsync(id);
        using var second = await api.SyncClientAsync(id);
        var upload = Upload(id);
        var start = await SaveAsync(first, Replace, upload);
        Assert.Equal(1, start.Cursor);
        var edit = SetTimer(start, 90000);
        var saved = await SaveAsync(first, Write, edit);
        var latest = await SaveAsync(second, Write, SetTimer(saved, 120000));
        Assert.Equal(start, await SaveAsync(first, Replace, upload));
        Assert.Equal(saved, await SaveAsync(first, Write, edit));
        using var altered = new StringContent(JsonSerializer.Serialize(edit, Json) + " ", Encoding.UTF8, "application/json");
        using var reused = await first.PostAsync(Write, altered, Token);
        Assert.Equal(HttpStatusCode.Conflict, reused.StatusCode);
        var pull = await first.GetFromJsonAsync<JsonElement>(
            $"/api/sync/pull?workspaceId={id}&generation={start.Generation}&cursor=1", Token);
        Assert.Equal(3, pull.GetProperty("cursor").GetInt64());
        var row = Assert.Single(pull.GetProperty("records").EnumerateArray());
        Assert.Equal(latest.BatchId, row.GetProperty("version").GetGuid());
        Assert.Equal(120000, row.GetProperty("value").GetProperty("settings").GetProperty("workMs").GetInt32());
    }

    [Fact]
    public async Task InvalidReplacementRollsBackBeforeAnotherDeviceCanReadIt()
    {
        await using var api = new TestApi();
        var id = await api.CreateWorkspaceAsync();
        using var client = await api.SyncClientAsync(id);
        var start = await SaveAsync(client, Replace, Upload(id));
        var records = Records();
        records[0] = new { target = new { kind = "timer" }, value = Timer(0) };
        var bad = new { workspaceId = id, start.Generation, batchId = Guid.NewGuid(), start.Cursor, records };
        using var failed = await client.PostAsJsonAsync(Replace, bad, Token);
        Assert.Equal(HttpStatusCode.BadRequest, failed.StatusCode);
        var saved = await SaveAsync(client, Write, SetTimer(start, 180000));
        Assert.Equal(2, saved.Cursor);
        using var stale = await client.PostAsJsonAsync(Replace, Upload(id, start.Generation, start.Cursor), Token);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var replaced = await SaveAsync(client, Replace, Upload(id, saved.Generation, saved.Cursor));
        Assert.NotEqual(saved.Generation, replaced.Generation);
        using var outdated = await client.PostAsJsonAsync(Write, SetTimer(saved, 60000), Token);
        Assert.Equal(HttpStatusCode.Conflict, outdated.StatusCode);
    }

    [Fact]
    public async Task DeletingASetSurvivesRestartsAndPreventsRecreationByAnOfflineDevice()
    {
        await using var api = new TestApi();
        var id = await api.CreateWorkspaceAsync();
        using var origin = await api.SyncClientAsync(id);
        var target = new { kind = "cabinet", cabinetId = "tasks" };
        var value = new
        {
            machine = new { id = "tasks", name = "Test", color = 0, tasks = Array.Empty<object>(), round = (object?)null },
        };
        object[] records = [.. Records(), new { target, value }];
        var start = await SaveAsync(origin, Replace, new
        {
            workspaceId = id,
            generation = Guid.Empty,
            batchId = Guid.NewGuid(),
            cursor = 0,
            records,
        });
        var removed = await SaveAsync(origin, Write, new
        {
            workspaceId = id,
            start.Generation,
            batchId = Guid.NewGuid(),
            guards = Array.Empty<object>(),
            changes = new[] { new { op = "remove", target, expected = start.BatchId } },
        });
        await api.RestartAsync();
        using var peer = await api.SyncClientAsync(id);
        var pull = await peer.GetFromJsonAsync<JsonElement>(
            $"/api/sync/pull?workspaceId={id}&generation={start.Generation}&cursor=1", Token);
        Assert.Empty(pull.GetProperty("records").EnumerateArray());
        var deleted = Assert.Single(pull.GetProperty("deleted").EnumerateArray());
        Assert.Equal(removed.BatchId, deleted.GetProperty("expected").GetGuid());
        Assert.Equal("tasks", deleted.GetProperty("target").GetProperty("cabinetId").GetString());
        foreach (var expected in new[] { "absent", start.BatchId.ToString(), removed.BatchId.ToString() })
        {
            using var refused = await peer.PostAsJsonAsync(Write, new
            {
                workspaceId = id,
                start.Generation,
                batchId = Guid.NewGuid(),
                guards = Array.Empty<object>(),
                changes = new[] { new { op = "put", target, expected, value } },
            }, Token);
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        }
    }

    [Fact]
    public async Task DeletingAndEditingTheSameSetCannotBothCommit()
    {
        await using var api = new TestApi();
        var id = await api.CreateWorkspaceAsync();
        using var first = await api.SyncClientAsync(id);
        using var second = await api.SyncClientAsync(id);
        var target = new { kind = "cabinet", cabinetId = "tasks" };
        static object Set(string name) => new
        {
            machine = new { id = "tasks", name, color = 0, tasks = Array.Empty<object>(), round = (object?)null },
        };
        object[] records = [.. Records(), new { target, value = Set("Test") }];
        var start = await SaveAsync(first, Replace, new
        {
            workspaceId = id,
            generation = Guid.Empty,
            batchId = Guid.NewGuid(),
            cursor = 0,
            records,
        });
        object WriteSet(object change) => new
        {
            workspaceId = id,
            start.Generation,
            batchId = Guid.NewGuid(),
            guards = Array.Empty<object>(),
            changes = new[] { change },
        };
        var responses = await Task.WhenAll(
            first.PostAsJsonAsync(Write, WriteSet(new { op = "remove", target, expected = start.BatchId }), Token),
            second.PostAsJsonAsync(Write, WriteSet(new { op = "put", target, expected = start.BatchId, value = Set("Edited") }), Token));
        Assert.Single(responses, response => response.StatusCode == HttpStatusCode.OK);
        Assert.Single(responses, response => response.StatusCode == HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task ConcurrentEditsOfOneVersionHaveOnlyOneWinner()
    {
        await using var api = new TestApi();
        var id = await api.CreateWorkspaceAsync();
        using var first = await api.SyncClientAsync(id);
        using var second = await api.SyncClientAsync(id);
        var initial = await SaveAsync(first, Replace, Upload(id));
        var responses = await Task.WhenAll(first.PostAsJsonAsync(Write, SetTimer(initial, 120000), Token),
            second.PostAsJsonAsync(Write, SetTimer(initial, 180000), Token));
        Assert.Single(responses, response => response.StatusCode == HttpStatusCode.OK);
        Assert.Single(responses, response => response.StatusCode == HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task GameUploadReservesSpaceForTheNextEditAndItsOriginalValue()
    {
        await using var api = new TestApi();
        var id = await api.CreateWorkspaceAsync();
        using var client = await api.SyncClientAsync(id);
        const string gameId = "cup";
        var target = new { kind = "game", gameId };
        object Game(string name, int size) => new
        {
            header = new { id = gameId, name },
            data = new
            {
                teams = Array.Empty<object>(),
                matches = Array.Empty<object>(),
                courts = 1,
                duration = 30,
                minutes = 4,
                change = 1,
                score = true,
                stage = "setup",
                notes = new string('a', size),
            },
        };
        object Publish(object value) => new
        {
            workspaceId = id,
            generation = Guid.Empty,
            batchId = Guid.NewGuid(),
            cursor = 0,
            records = new object[] { new { target, value } }.Concat(Records()),
        };
        const int limit = 7 * 1024 * 1024;
        var size = limit - JsonSerializer.SerializeToUtf8Bytes(Game("A", 0), Json).Length;
        using var rejected = await client.PostAsJsonAsync(Replace, Publish(Game("A", size + 1)), Token);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, rejected.StatusCode);
        var before = Game("A", size);
        var start = await SaveAsync(client, Replace, Publish(before));
        var saved = await SaveAsync(client, Write, new
        {
            workspaceId = id,
            start.Generation,
            batchId = Guid.NewGuid(),
            guards = Array.Empty<object>(),
            changes = new[] { new { op = "put", target, expected = start.BatchId, value = Game("B", size) } },
            gameBases = new[] { new { gameId, value = before } },
        });
        Assert.Equal(2, saved.Cursor);
    }

    [Fact]
    public async Task OfflineMatchEditsOnDifferentCourtsPreserveBothScores()
    {
        await using var api = new TestApi();
        var id = await api.CreateWorkspaceAsync();
        using var first = await api.SyncClientAsync(id);
        using var second = await api.SyncClientAsync(id);
        const string gameId = "cup";
        var target = new { kind = "game", gameId };
        object Game(int left, int right)
        {
            object Match(int a, int b, int court, int score) => new
            {
                a,
                b,
                slot = 1,
                court,
                score = new[] { score, 0 },
                clock = new { seconds = 240, left = 240, ends = 0 },
                done = false,
                started = true,
            };
            return new
            {
                header = new { id = gameId, name = "Turniej" },
                data = new
                {
                    teams = Enumerable.Range(1, 4).Select(n => new { name = $"Team {n}", members = Array.Empty<object>() }),
                    matches = new[] { Match(0, 1, 1, left), Match(2, 3, 2, right) },
                    courts = 2,
                    duration = 30,
                    minutes = 4,
                    change = 1,
                    score = true,
                    stage = "live",
                },
            };
        }
        object[] records = [.. Records(), new { target, value = Game(0, 0) }];
        var start = await SaveAsync(first, Replace, new
        {
            workspaceId = id,
            generation = Guid.Empty,
            batchId = Guid.NewGuid(),
            cursor = 0,
            records,
        });
        object Score(Receipt basis, object before, object after) => new
        {
            workspaceId = id,
            start.Generation,
            batchId = Guid.NewGuid(),
            guards = Array.Empty<object>(),
            changes = new[] { new { op = "put", target, expected = basis.BatchId, value = after } },
            gameBases = new[] { new { gameId, value = before } },
        };
        await SaveAsync(first, Write, Score(start, Game(0, 0), Game(1, 0)));
        var right = await SaveAsync(second, Write, Score(start, Game(0, 0), Game(0, 2)));
        using var blind = await second.PostAsJsonAsync(Write, new
        {
            workspaceId = id,
            start.Generation,
            batchId = Guid.NewGuid(),
            guards = Array.Empty<object>(),
            changes = new[] { new { op = "put", target, expected = right.BatchId, value = Game(0, 3) } },
        }, Token);
        Assert.Equal(HttpStatusCode.Conflict, blind.StatusCode);
        using var removal = await second.PostAsJsonAsync(Write, new
        {
            workspaceId = id,
            start.Generation,
            batchId = Guid.NewGuid(),
            guards = Array.Empty<object>(),
            changes = new[] { new { op = "remove", target, expected = right.BatchId } },
        }, Token);
        Assert.Equal(HttpStatusCode.Conflict, removal.StatusCode);
        await SaveAsync(second, Write, Score(right, Game(0, 2), Game(0, 3)));
        using var stale = await first.PostAsJsonAsync(Write, Score(start, Game(0, 0), Game(2, 0)), Token);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var pull = await first.GetFromJsonAsync<JsonElement>(
            $"/api/sync/pull?workspaceId={id}&generation={start.Generation}&cursor=1", Token);
        var row = Assert.Single(pull.GetProperty("records").EnumerateArray());
        Assert.True(JsonElement.DeepEquals(JsonSerializer.SerializeToElement(Game(1, 3), Json), row.GetProperty("value")));
        var observed = start with { BatchId = row.GetProperty("version").GetGuid() };
        var next = await SaveAsync(first, Write, Score(observed, Game(1, 3), Game(2, 3)));
        await SaveAsync(first, Write, Score(next, Game(2, 3), Game(1, 3)));
        using var reverted = await second.PostAsJsonAsync(Write, Score(observed, Game(1, 3), Game(4, 3)), Token);
        Assert.Equal(HttpStatusCode.Conflict, reverted.StatusCode);
    }

    [Fact]
    public async Task OnlyTheOriginCanPublishAndRevocationStopsEvenReceiptReplay()
    {
        await using var api = new TestApi();
        var id = await api.CreateWorkspaceAsync();
        using var origin = api.Client(await api.IssueAsync(id));
        using var peer = api.Client();
        var review = await PairingRequests.RequestAsync(origin, peer);
        await PairingRequests.PostAsync(origin, "approve", review.Body);
        await PairingRequests.PostAsync(peer, "complete", new { review.RequestId });
        peer.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(peer));
        origin.DefaultRequestHeaders.Add(CsrfHeader, await CsrfAsync(origin));
        using var denied = await peer.PostAsJsonAsync(Replace, Upload(id), Token);
        Assert.Equal(HttpStatusCode.Conflict, denied.StatusCode);
        var start = await SaveAsync(origin, Replace, Upload(id));
        var edit = SetTimer(start, 90000);
        await SaveAsync(peer, Write, edit);
        var device = Assert.Single(await ListAsync(peer), d => d.IsCurrent);
        using var revoke = await origin.DeleteAsync($"{Devices}/{device.Id}", Token);
        Assert.Equal(HttpStatusCode.NoContent, revoke.StatusCode);
        using var replay = await peer.PostAsJsonAsync(Write, edit, Token);
        Assert.Equal(HttpStatusCode.Unauthorized, replay.StatusCode);
        using var pull = await peer.GetAsync($"/api/sync/pull?workspaceId={id}&cursor=0", Token);
        Assert.Equal(HttpStatusCode.Unauthorized, pull.StatusCode);
    }

    [Fact]
    public async Task RejectedRequestsReserveNeitherBatchIdNorCursor()
    {
        await using var api = new TestApi();
        var id = await api.CreateWorkspaceAsync();
        using var client = await api.SyncClientAsync(id);
        var start = await SaveAsync(client, Replace, Upload(id));
        var edit = SetTimer(start, 60000);
        var valid = JsonSerializer.Serialize(edit, Json);
        foreach (var invalid in new[]
        {
            valid.Replace("\"kind\":\"timer\"", "\"kind\":\"unknown\""),
            valid.Replace("\"kind\":\"timer\"", "\"kind\":\"timer\",\"kind\":\"timer\""),
            valid.Replace("\"kind\":\"timer\"", "\"kind\":\"timer\",\"groupId\":\"other\""),
            valid.Replace("\"op\":\"put\"", "\"op\":\"set\""),
            valid.Replace("\"op\":\"put\"", "\"op\":\"remove\""),
            valid.Replace("\"guards\":[]", "\"guards\":[null]"),
            valid.Replace("\"changes\":[", "\"changes\":[null,"),
        })
        {
            using var body = new StringContent(invalid, Encoding.UTF8, "application/json");
            using var response = await client.PostAsync(Write, body, Token);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }
        var exact = valid.PadRight(16 * 1024 * 1024);
        using var over = new StringContent(exact + " ", Encoding.UTF8, "application/json");
        using var refused = await client.PostAsync(Write, over, Token);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, refused.StatusCode);
        using var atLimit = new StringContent(exact, Encoding.UTF8, "application/json");
        using var accepted = await client.PostAsync(Write, atLimit, Token);
        Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
        Assert.Equal(2, (await accepted.Content.ReadFromJsonAsync<Receipt>(Token))!.Cursor);
    }

    [Fact]
    public async Task CookieAndCsrfTokenCannotAuthorizeAnotherWorkspace()
    {
        await using var api = new TestApi();
        var id = await api.CreateWorkspaceAsync();
        using var client = await api.SyncClientAsync(id);
        var other = await api.CreateWorkspaceAsync();
        using var write = await client.PostAsJsonAsync(Replace, Upload(other), Token);
        Assert.Equal(HttpStatusCode.Unauthorized, write.StatusCode);
        using var read = await client.GetAsync($"/api/sync/pull?workspaceId={other}&cursor=0", Token);
        Assert.Equal(HttpStatusCode.Unauthorized, read.StatusCode);
        client.DefaultRequestHeaders.Remove(CsrfHeader);
        using var noToken = await client.PostAsJsonAsync(Replace, Upload(id), Token);
        Assert.Equal(HttpStatusCode.Forbidden, noToken.StatusCode);
    }
}
