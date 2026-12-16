using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Klasownia.Api.Tests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.ClassRequests;
using static Klasownia.Api.Tests.Support.SyncRequests;

namespace Klasownia.Api.Tests.Classes;

public sealed class ClassCommandsTests : IAsyncDisposable
{
    private readonly TestApi _app = new();

    public ValueTask DisposeAsync() => _app.DisposeAsync();

    [Fact]
    public async Task ClassWritesRequireSessionAndCsrfAsync()
    {
        using var anonymous = _app.Client();
        using var unsigned = await PostClassAsync(anonymous, "{}");
        Assert.Equal(HttpStatusCode.Unauthorized, unsigned.StatusCode);
        using var signed = _app.Client(await _app.IssueAsync(await _app.CreateWorkspaceAsync()));
        using var csrf = await PostClassAsync(signed, "{}");
        Assert.Equal(HttpStatusCode.Forbidden, csrf.StatusCode);
    }

    [Fact]
    public async Task ClassCreationRequiresAnInitializedTeachingWorkspaceAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(workspace);
        var body = ClassBody(workspace, await DeviceIdAsync(client), Guid.NewGuid(), baseCursor: 0);
        var denied = await SyncJsonAsync(PostClassAsync(client, body), HttpStatusCode.Conflict);
        Assert.Equal("workspaceNotInitialized", denied.GetProperty("code").GetString());
        await InitializeTeachingAsync(client, workspace);
        await SyncJsonAsync(PostClassAsync(client, body));
    }

    [Fact]
    public async Task ClassReadsExactRosterAndReplaysOriginalBytesAfterAnotherCommitAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(workspace);
        var device = await InitializeTeachingAsync(client, workspace);
        var query = TeachingQuery(workspace, device);
        var empty = await SyncJsonAsync(client.GetAsync(query, Token));
        Assert.Empty(empty.GetProperty("classes").EnumerateArray());
        var mutation = Guid.NewGuid();
        var body = ClassBody(workspace, device, mutation);
        var request = JsonSerializer.Deserialize<JsonElement>(body);
        var ack = await SyncJsonAsync(PostClassAsync(client, body));
        Assert.Equal(3, ack.EnumerateObject().Count());
        Assert.Equal(mutation, ack.GetProperty("mutationId").GetGuid());
        Assert.Equal(0, ack.GetProperty("generation").GetInt64());
        Assert.Equal(2, ack.GetProperty("cursor").GetInt64());
        var snapshot = await SyncJsonAsync(client.GetAsync(query, Token));
        var parent = Assert.Single(snapshot.GetProperty("classes").EnumerateArray());
        Assert.Equal(2, snapshot.GetProperty("cursor").GetInt64());
        Assert.Equal(request.GetProperty("classId").GetGuid(), parent.GetProperty("key").GetGuid());
        Assert.Equal(ClassSource + "0", parent.GetProperty("value").GetProperty("sourceId").GetString());
        Assert.Equal(ClassName, parent.GetProperty("value").GetProperty("name").GetString());
        Assert.False(parent.GetProperty("value").GetProperty("archived").GetBoolean());
        Assert.True(JsonElement.DeepEquals(request.GetProperty("extensions"), parent.GetProperty("value").GetProperty("extensions")));
        Assert.Equal(4, parent.GetProperty("value").EnumerateObject().Count());
        var rows = snapshot.GetProperty("pupils");
        Assert.Equal(2, rows.GetArrayLength());
        for (var i = 0; i < 2; i++)
        {
            var pupil = rows[i];
            Assert.Equal(i == 0 ? 5 : 2, pupil.GetProperty("value").EnumerateObject().Count());
            Assert.Equal(i, pupil.GetProperty("position").GetInt32());
            Assert.Equal(2, pupil.GetProperty("revision").GetInt64());
            Assert.Equal(request.GetProperty("pupils")[i].GetProperty("pupilId").GetGuid(), pupil.GetProperty("key").GetProperty("pupilId").GetGuid());
            Assert.Equal(ClassSource, pupil.GetProperty("value").GetProperty("sourceId").GetString());
            Assert.Equal(ClassName, pupil.GetProperty("value").GetProperty("name").GetString());
        }
        Assert.False(rows[0].GetProperty("value").GetProperty("temporary").GetBoolean());
        Assert.True(rows[0].GetProperty("value").GetProperty("absent").GetBoolean());
        Assert.True(JsonElement.DeepEquals(request.GetProperty("pupils")[0].GetProperty("extensions"), rows[0].GetProperty("value").GetProperty("extensions")));
        Assert.False(rows[1].GetProperty("value").TryGetProperty("temporary", out _));
        Assert.False(rows[1].GetProperty("value").TryGetProperty("absent", out _));
        Assert.False(rows[1].GetProperty("value").TryGetProperty("extensions", out _));
        await SyncJsonAsync(PostClassAsync(client, ClassBody(workspace, device, Guid.NewGuid(), 1)));
        Assert.True(JsonElement.DeepEquals(ack, await SyncJsonAsync(PostClassAsync(client, body))));
        var reuse = await SyncJsonAsync(PostClassAsync(client, body + " "), HttpStatusCode.Conflict);
        Assert.Equal("mutationIdReused", reuse.GetProperty("code").GetString());
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.Equal(3, (await db.Workspaces.SingleAsync(Token)).Cursor);
        Assert.Equal(3, await db.MutationReceipts.CountAsync(Token));
        _app.AssertNotLogged(ClassName, ClassSource, ClassExtra);
    }

    [Fact]
    public async Task ClassRejectsMalformedRequestsWithoutCreatingReceiptsAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(workspace);
        var body = ClassBody(workspace, Assert.Single(await ListAsync(client)).Id, Guid.NewGuid());
        foreach (var bad in new[]
        {
            "{}", "[]", "null", body.Replace("\"pupils\":", "\"pupils\":42,\"unused\":"),
            body.Replace("\"pupils\":[", "\"pupils\":[null,"), body.Replace("\"archived\":false", "\"archived\":null"),
            body.Replace(ClassExtra, "\\uD800"), body.Replace("\"tags\"", "\"\\uDC00\""),
            body.Replace("\"generation\":0", "\"generation\":-0"), body.Replace("[1,null]", "[1e999,null]"),
            body.Replace("\"temporary\":false", "\"temporary\":true,\"temporary\":false"),
        })
        {
            using var refused = await PostClassAsync(client, bad);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        Assert.False(await db.MutationReceipts.AnyAsync(Token));
        Assert.False(await db.Classes.AnyAsync(Token));
    }

    [Fact]
    public async Task ClassCanReadMaximumDepthExtensionsInFullAndDeltaResponsesAsync()
    {
        var workspace = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(workspace);
        var device = await InitializeTeachingAsync(client, workspace);
        var query = TeachingQuery(workspace, device);
        var template = ClassBody(workspace, device, Guid.NewGuid());
        var extension = "{\"value\":" + new string('[', 62) + "\"deep\"" + new string(']', 62) + "}";
        var body = template.Replace("{\"classId\":\"original\",\"extra\":{\"preferences\":\"" + ClassExtra + "\"}}", extension);
        Assert.NotEqual(template, body);
        using var tooDeep = await PostClassAsync(client, body.Replace(extension, "{\"nested\":" + extension + "}"));
        Assert.Equal(HttpStatusCode.BadRequest, tooDeep.StatusCode);
        await SyncJsonAsync(PostClassAsync(client, body));
        foreach (var url in new[] { query, query + "&after=1" })
        {
            using var response = await client.GetAsync(url, Token);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var data = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(Token),
                new JsonDocumentOptions { MaxDepth = 67 });
            var parent = Assert.Single(data.RootElement.GetProperty("classes").EnumerateArray());
            Assert.True(JsonElement.DeepEquals(JsonElement.Parse(extension), parent.GetProperty("value").GetProperty("extensions")));
        }
        var unchanged = await SyncJsonAsync(client.GetAsync(query + "&after=2", Token));
        Assert.Empty(unchanged.GetProperty("classes").EnumerateArray());
        Assert.Empty(unchanged.GetProperty("pupils").EnumerateArray());
    }

    [Fact]
    public async Task ClassOnlyChangesTheEditedPupilAndRequiresAReconfirmedDeleteAsync()
    {
        var workspaceId = await _app.CreateWorkspaceAsync();
        using var first = await _app.SyncClientAsync(workspaceId);
        var deviceId = await InitializeTeachingAsync(first, workspaceId);
        using var peer = await _app.SyncClientAsync(workspaceId);
        var peerId = Assert.Single(await ListAsync(peer), d => d.IsCurrent).Id;
        var query = TeachingQuery(workspaceId, deviceId);
        var body = ClassBody(workspaceId, deviceId, Guid.NewGuid());
        var create = JsonSerializer.Deserialize<JsonElement>(body);
        var classId = create.GetProperty("classId").GetGuid();
        var pupils = create.GetProperty("pupils");
        var left = pupils[0].GetProperty("pupilId").GetGuid();
        var right = pupils[1].GetProperty("pupilId").GetGuid();
        await SyncJsonAsync(PostClassAsync(first, body));
        var rename = new
        {
            workspaceId,
            deviceId,
            classId,
            pupilId = left,
            mutationId = Guid.NewGuid(),
            generation = 0,
            baseCursor = 2,
            expectedRevision = 2,
            name = "  New\u2028name  ",
        };
        var ack = await SyncJsonAsync(first.PostAsJsonAsync(ClassRename, rename, Token));
        Assert.Equal(3, ack.GetProperty("cursor").GetInt64());
        var delta = await SyncJsonAsync(first.GetAsync(query + "&after=2", Token));
        Assert.Empty(delta.GetProperty("classes").EnumerateArray());
        var row = Assert.Single(delta.GetProperty("pupils").EnumerateArray());
        Assert.Equal(left, row.GetProperty("key").GetProperty("pupilId").GetGuid());
        Assert.Equal(rename.name, row.GetProperty("value").GetProperty("name").GetString());
        Assert.True(JsonElement.DeepEquals(pupils[0].GetProperty("extensions"), row.GetProperty("value").GetProperty("extensions")));
        var stale = rename with { deviceId = peerId, mutationId = Guid.NewGuid() };
        var conflict = await SyncJsonAsync(peer.PostAsJsonAsync(ClassRename, stale, Token), HttpStatusCode.Conflict);
        Assert.Equal("revisionConflict", conflict.GetProperty("code").GetString());
        await SyncJsonAsync(peer.PostAsJsonAsync(ClassRename, stale with { pupilId = right, name = "Other" }, Token));
        Assert.True(JsonElement.DeepEquals(ack, await SyncJsonAsync(first.PostAsJsonAsync(ClassRename, rename, Token))));
        var followUp = rename with { expectedRevision = 3, mutationId = Guid.NewGuid(), name = "Again" };
        await SyncJsonAsync(first.PostAsJsonAsync(ClassRename, followUp, Token));
        var delete = new { workspaceId, deviceId, classId, mutationId = Guid.NewGuid(), generation = 0, baseCursor = 4, expectedRevision = 2 };
        var newer = await SyncJsonAsync(first.PostAsJsonAsync(ClassDelete, delete, Token), HttpStatusCode.Conflict);
        Assert.Equal("revisionConflict", newer.GetProperty("code").GetString());
        var confirmed = delete with { mutationId = Guid.NewGuid(), baseCursor = 5 };
        var removed = await SyncJsonAsync(first.PostAsJsonAsync(ClassDelete, confirmed, Token));
        Assert.Equal(6, removed.GetProperty("cursor").GetInt64());
        Assert.True(JsonElement.DeepEquals(removed, await SyncJsonAsync(first.PostAsJsonAsync(ClassDelete, confirmed, Token))));
        var full = await SyncJsonAsync(first.GetAsync(query, Token));
        Assert.Empty(full.GetProperty("classes").EnumerateArray());
        Assert.Empty(full.GetProperty("pupils").EnumerateArray());
        var markers = await SyncJsonAsync(first.GetAsync(query + "&after=5", Token));
        var parent = Assert.Single(markers.GetProperty("classes").EnumerateArray());
        Assert.Equal(3, parent.EnumerateObject().Count());
        Assert.Equal(classId, parent.GetProperty("key").GetGuid());
        Assert.Equal(6, parent.GetProperty("revision").GetInt64());
        Assert.True(parent.GetProperty("deleted").GetBoolean());
        var children = markers.GetProperty("pupils").EnumerateArray().ToArray();
        Assert.Equal(new[] { left, right }.Order(), children.Select(p => p.GetProperty("key").GetProperty("pupilId").GetGuid()).Order());
        Assert.All(children, child =>
        {
            Assert.Equal(3, child.EnumerateObject().Count());
            Assert.Equal(classId, child.GetProperty("key").GetProperty("classId").GetGuid());
            Assert.True(child.GetProperty("deleted").GetBoolean());
            Assert.Equal(6, child.GetProperty("revision").GetInt64());
        });
        var recreate = body.Replace(create.GetProperty("mutationId").GetString()!, Guid.NewGuid().ToString());
        await SyncJsonAsync(PostClassAsync(first, recreate), HttpStatusCode.Conflict);
        await SyncJsonAsync(PostClassAsync(first, recreate.Replace(classId.ToString(), Guid.NewGuid().ToString())),
            HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task ClassRenameReadsOnlyTheTargetNameEvenWithDamagedUnrelatedCellsAsync()
    {
        var workspaceId = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(workspaceId);
        var deviceId = await InitializeTeachingAsync(client, workspaceId);
        var body = ClassBody(workspaceId, deviceId, Guid.NewGuid());
        await SyncJsonAsync(PostClassAsync(client, body));
        await SyncJsonAsync(PostClassAsync(client, ClassBody(workspaceId, deviceId, Guid.NewGuid(), 1)));
        var create = JsonElement.Parse(body);
        var classId = create.GetProperty("classId").GetGuid();
        var pupilId = create.GetProperty("pupils")[0].GetProperty("pupilId").GetGuid();
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        await db.Database.ExecuteSqlRawAsync("""
            UPDATE Classes SET NameCipher = zeroblob(40), SourceIdCipher = zeroblob(40), MetadataCipher = zeroblob(40);
            UPDATE ClassPupils SET SourceIdCipher = zeroblob(40), MetadataCipher = zeroblob(40);
            """, Token);
        await db.Database.ExecuteSqlAsync($"UPDATE ClassPupils SET NameCipher = zeroblob(40) WHERE RowId <> {pupilId}", Token);
        var rename = new
        {
            workspaceId,
            deviceId,
            classId,
            pupilId,
            generation = 0,
            baseCursor = 3,
            expectedRevision = 2,
            mutationId = Guid.NewGuid(),
            name = "Ż🦉",
        };
        var result = await SyncJsonAsync(client.PostAsJsonAsync(ClassRename, rename, Token));
        Assert.Equal(4, result.GetProperty("cursor").GetInt64());
        await db.Database.ExecuteSqlAsync($"UPDATE ClassPupils SET NameCipher = zeroblob(40) WHERE RowId = {pupilId}", Token);
        using var failed = await client.PostAsJsonAsync(ClassRename, rename with { mutationId = Guid.NewGuid(), expectedRevision = 4 }, Token);
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        Assert.Equal(4, await db.MutationReceipts.CountAsync(Token));
        Assert.False(await db.Classes.AnyAsync(c => c.Revision == 4, Token));
        Assert.Equal(pupilId, (await db.ClassPupils.SingleAsync(p => p.Revision == 4, Token)).RowId);
    }

    [Fact]
    public async Task ClassCompactsMetadataButReplaysOnlyIdenticalRequestsAsync()
    {
        var workspaceId = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(workspaceId);
        var deviceId = await InitializeTeachingAsync(client, workspaceId);
        var classId = Guid.NewGuid();
        var pupilId = Guid.NewGuid();
        var compact = JsonSerializer.Serialize(new
        {
            workspaceId,
            deviceId,
            classId,
            mutationId = Guid.NewGuid(),
            generation = 0,
            baseCursor = 1,
            position = 0,
            sourceId = "a",
            name = "Ż",
            extensions = new { value = 0 },
            pupils = new[] { new { pupilId, sourceId = "b", name = "🦉", absent = false } },
        });
        var padded = compact.Replace("\"value\":0", "\"value\":" + new string(' ', 4096) + "0");
        using var invalid = await PostClassAsync(client, compact.Replace("\"value\":0", "\"value\":0." + new string('0', 4096)));
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        var ack = await SyncJsonAsync(PostClassAsync(client, padded));
        var reused = await SyncJsonAsync(PostClassAsync(client, compact), HttpStatusCode.Conflict);
        Assert.Equal("mutationIdReused", reused.GetProperty("code").GetString());
        await using var scope = _app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<KlasowniaDbContext>();
        var parent = await db.Classes.SingleAsync(Token);
        var workspace = await db.Workspaces.SingleAsync(Token);
        Assert.Equal(2, workspace.Cursor);
        using var protector = db.ProtectRows(workspace);
        Assert.Equal("{\"value\":0}", protector.ForClass(classId).Read("metadata", parent.MetadataCipher!));
        Assert.True(JsonElement.DeepEquals(ack, await SyncJsonAsync(PostClassAsync(client, padded))));
        using var peer = await _app.SyncClientAsync(workspaceId);
        var denied = await SyncJsonAsync(PostClassAsync(peer, padded), HttpStatusCode.Conflict);
        Assert.Equal("deviceChanged", denied.GetProperty("code").GetString());
    }

    [Fact]
    public async Task ClassChecksLargeRostersAgainstDeletedPupilIdsAsync()
    {
        var workspaceId = await _app.CreateWorkspaceAsync();
        using var client = await _app.SyncClientAsync(workspaceId);
        var deviceId = await InitializeTeachingAsync(client, workspaceId);
        var body = ClassBody(workspaceId, deviceId, Guid.NewGuid());
        await SyncJsonAsync(PostClassAsync(client, body));
        var original = JsonElement.Parse(body);
        var removedId = original.GetProperty("pupils")[0].GetProperty("pupilId").GetGuid();
        await SyncJsonAsync(client.PostAsJsonAsync(ClassDelete, new
        {
            workspaceId,
            deviceId,
            classId = original.GetProperty("classId"),
            mutationId = Guid.NewGuid(),
            generation = 0,
            expectedRevision = 2,
            baseCursor = 2,
        }, Token));
        // More than the default SQLite limit of 32766 SQL parameters. The last ID is a tombstone.
        var pupils = Enumerable.Range(1, 32768).Select(i => new
        {
            pupilId = i == 32768 ? removedId : Guid.NewGuid(),
            name = "",
            sourceId = "a",
        });
        var result = await SyncJsonAsync(client.PostAsJsonAsync(ClassCreate, new
        {
            workspaceId,
            deviceId,
            classId = Guid.NewGuid(),
            mutationId = Guid.NewGuid(),
            generation = 0,
            baseCursor = 3,
            position = 0,
            name = "",
            sourceId = "b",
            pupils,
        }, Token), HttpStatusCode.Conflict);
        Assert.Equal("revisionConflict", result.GetProperty("code").GetString());
    }
}
