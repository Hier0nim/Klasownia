using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Klasownia.Api;
using Klasownia.Api.Classroom;
using CabinetsStore = Klasownia.Api.Classroom.Cabinets;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Klasownia.Api.Tests.Classroom.Cabinets;

public sealed class CabinetsTests
{
    private static CancellationToken Token => TestContext.Current.CancellationToken;
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private const string CabinetId = "zestaw/ą \"skrytki\":1";
    private const string TaskUrl = "https://example.org/zadanie";

    [Fact]
    public async Task CabinetRoundTripsWireValueAndEncryptsSensitiveFields()
    {
        await using var test = await CabinetTestDb.CreateAsync();
        var value = Json("""
            {
              "machine": {
                "id": "zestaw/ą \"skrytki\":1",
                "name": "  Zadania  ",
                "color": 1,
                "tasks": [
                  {"id":"t1","title":"Zadanie","url":"https://example.org/zadanie","ignored":true},
                  {"id":"t2","title":"","url":"https://example.org/2"}
                ],
                "round": {
                  "number": 4,
                  "extra": "drop",
                  "boxes": [
                    {"id":"b1","taskId":"t2","opened":false,"ignored":1},
                    {"id":"b2","taskId":"t1","opened":true}
                  ]
                }
              },
              "session": {
                "mode": "queue",
                "drawn": ["s1"],
                "queue": ["s2", "s1"],
                "current": "s2",
                "served": [],
                "roundId": "b1",
                "rosterKey": "class:7b",
                "rosterLabel": "",
                "students": [
                  {"id":"s1","name":"Ala","label":2,"temporary":false,"extra":{"nested":[1,null]}},
                  {"id":"s2","name":"Ola","absent":true}
                ],
                "roster": [
                  {"id":"s1","name":"Ala","label":2,"extra":"old"}
                ],
                "guests": [],
                "fractions": {"x": [1, null]}
              }
            }
            """);
        var target = new Target("cabinet", CabinetId);
        await test.ApplyPutAsync(target, value);
        await test.CommitAsync();

        var read = await test.ReadAsync(target);
        var expected = Json("""
            {
              "machine": {
                "id": "zestaw/ą \"skrytki\":1",
                "name": "Zadania",
                "color": 1,
                "tasks": [
                  {"id":"t1","title":"Zadanie","url":"https://example.org/zadanie"},
                  {"id":"t2","title":"","url":"https://example.org/2"}
                ],
                "round": {
                  "number": 4,
                  "boxes": [
                    {"id":"b1","taskId":"t2","opened":false},
                    {"id":"b2","taskId":"t1","opened":true}
                  ]
                }
              },
              "session": {
                "mode": "queue",
                "drawn": ["s1"],
                "queue": ["s2", "s1"],
                "current": "s2",
                "served": [],
                "roundId": "b1",
                "rosterKey": "class:7b",
                "rosterLabel": "",
                "students": [
                  {"id":"s1","name":"Ala","label":2,"temporary":false,"extra":{"nested":[1,null]}},
                  {"id":"s2","name":"Ola","absent":true}
                ],
                "roster": [
                  {"id":"s1","name":"Ala","label":2,"extra":"old"}
                ],
                "guests": [],
                "fractions": {"x": [1, null]}
              }
            }
            """);
        AssertJsonEqual(expected, read[target]);
        var machine = (await test.Db.Set<CabinetRecordRow>().AsNoTracking().SingleAsync(Token));
        Assert.DoesNotContain("Zadania", Encoding.UTF8.GetString(machine.NameCipher));
        var task = await test.Db.Set<CabinetTaskRow>().AsNoTracking()
            .SingleAsync(row => row.TaskId == "t1", Token);
        Assert.DoesNotContain("Zadanie", Encoding.UTF8.GetString(task.TitleCipher));

        var withoutDemo = Json("""
            {"machine":{"id":"no-demo","name":"Bez demo","color":0,
              "tasks":[],"round":null}}
            """);
        var noDemoTarget = new Target("cabinet", "no-demo");
        await test.ApplyPutAsync(noDemoTarget, withoutDemo);
        await test.CommitAsync();
        var noDemo = await test.ReadAsync(noDemoTarget);
        AssertJsonEqual(Json("""{"machine":{"id":"no-demo","name":"Bez demo","color":0,"tasks":[],"round":null}}"""),
            noDemo[noDemoTarget]);

        var withDemo = Json("""
            {"machine":{"id":"demo","name":"Demo","color":2,"demo":false,
              "tasks":[],"round":null}}
            """);
        var demoTarget = new Target("cabinet", "demo");
        await test.ApplyPutAsync(demoTarget, withDemo);
        await test.CommitAsync();
        var demo = await test.ReadAsync(demoTarget);
        AssertJsonEqual(Json("""{"machine":{"id":"demo","name":"Demo","color":2,"demo":false,"tasks":[],"round":null}}"""),
            demo[demoTarget]);
    }

    [Fact]
    public async Task CabinetUpdateReplacesChildrenAndRemoveDeletesEverything()
    {
        await using var test = await CabinetTestDb.CreateAsync();
        var target = new Target("cabinet", CabinetId);
        await test.ApplyPutAsync(target, FullCabinetJson());
        await test.CommitAsync();
        var updated = Json("""
            {
              "machine": {
                "id": "zestaw/ą \"skrytki\":1",
                "name": "Nowa",
                "color": 3,
                "demo": true,
                "tasks": [
                  {"id":"t2","title":"Nowe 2","url":"https://example.org/new2"},
                  {"id":"t1","title":"Nowe 1","url":"https://example.org/new1"}
                ],
                "round": {
                  "number": 5,
                  "boxes": [
                    {"id":"b9","taskId":"t1","opened":false},
                    {"id":"b10","taskId":"t2","opened":true}
                  ]
                }
              }
            }
            """);
        await test.ApplyPutAsync(target, updated, expected: Guid.NewGuid().ToString("D"));
        await test.CommitAsync();
        var read = await test.ReadAsync(target);
        AssertJsonEqual(updated, read[target]);
        Assert.Equal(2, await test.Db.Set<CabinetTaskRow>().CountAsync(Token));
        Assert.Equal(2, await test.Db.Set<CabinetBoxRow>().CountAsync(Token));
        Assert.Equal(0, await test.Db.Set<CabinetSessionRow>().CountAsync(Token));
        Assert.Equal(0, await test.Db.Set<CabinetSessionEntryRow>().CountAsync(Token));
        Assert.Equal(0, await test.Db.Set<CabinetSessionStudentRow>().CountAsync(Token));

        await test.ApplyRemoveAsync(target);
        await test.CommitAsync();
        Assert.Empty(await test.ReadAsync(target));
        Assert.Equal(0, await test.Db.Set<CabinetRecordRow>().CountAsync(Token));
        Assert.Equal(0, await test.Db.Set<CabinetTaskRow>().CountAsync(Token));
        Assert.Equal(0, await test.Db.Set<CabinetRoundRow>().CountAsync(Token));
        Assert.Equal(0, await test.Db.Set<CabinetBoxRow>().CountAsync(Token));
    }

    [Theory]
    [InlineData("""{"machine":{"id":"other","name":"N","color":0,"tasks":[],"round":null}}""")]
    [InlineData("""{"machine":{"id":"cab","name":" ","color":0,"tasks":[],"round":null}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":5,"tasks":[],"round":null}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"demo":null,"tasks":[],"round":null}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[{"id":"t","title":"x","url":"javascript:alert(1)"}],"round":null}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[{"id":"t","title":"x","url":"https://u:p@example.org/"}],"round":null}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[{"id":"t","title":"x","url":"https://example.org/zadanie","extra":1},{"id":"t","title":"y","url":"https://example.org/2"}],"round":null}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[{"id":"t","title":"x","url":"https://example.org/1"}],"round":{"number":0,"boxes":[{"id":"b","taskId":"t","opened":false}]}}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[{"id":"t","title":"x","url":"https://example.org/1"}],"round":{"number":1,"boxes":[{"id":"b","taskId":"missing","opened":false}]}}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[],"round":{"number":1,"boxes":[]}}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[],"round":null,"extra":true}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[],"round":null},"extra":true}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[{"id":"t","title":"x","url":"https://example.org/1"}],"round":{"number":1,"boxes":[{"id":"b","taskId":"t","opened":false}]}},"session":{"mode":"single","drawn":[],"queue":[],"current":"","served":[],"roundId":"wrong","rosterKey":"k","students":[]}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[{"id":"t","title":"x","url":"https://example.org/1"}],"round":{"number":1,"boxes":[{"id":"b","taskId":"t","opened":false}]}},"session":{"mode":"single","drawn":[],"queue":[],"current":"","served":[],"roundId":"b","rosterKey":"k","students":[{"id":"s","name":"N","label":0}]}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[{"id":"t","title":"x","url":"https://example.org/1"}],"round":{"number":1,"boxes":[{"id":"b","taskId":"t","opened":false}]}},"session":{"mode":"single","drawn":[],"queue":[],"current":"","served":[],"roundId":"b","rosterKey":"k","students":[],"rosterLabel":null}}""")]
    [InlineData("""{"machine":{"id":"cab","name":"N","color":0,"tasks":[],"round":null,"__proto__":{}}}""")]
    public async Task InvalidCabinetValuesAreRejected(string json)
    {
        await using var test = await CabinetTestDb.CreateAsync();
        var target = new Target("cabinet", "cab");
        await Assert.ThrowsAsync<InvalidEditException>(() => test.ApplyPutAsync(target, Json(json)));
        Assert.Equal(0, await test.Db.Set<CabinetRecordRow>().CountAsync(Token));
    }

    [Fact]
    public async Task CabinetValidationRejectsDuplicateKeysAndOverlongValues()
    {
        await using var test = await CabinetTestDb.CreateAsync();
        var target = new Target("cabinet", "cab");
        var duplicate = Json("""
            {"machine":{"id":"cab","id":"cab","name":"N","color":0,"tasks":[],"round":null}}
            """, duplicates: true);
        await Assert.ThrowsAsync<InvalidEditException>(() => test.ApplyPutAsync(target, duplicate));

        var longTitle = new string('x', 101);
        var overlongTitle = Json($$$"""
            {"machine":{"id":"cab","name":"N","color":0,"tasks":[{"id":"t","title":"{{{longTitle}}}","url":"https://example.org/"}],"round":null}}
            """);
        await Assert.ThrowsAsync<InvalidEditException>(() => test.ApplyPutAsync(target, overlongTitle));

        var overlongUrl = "https://example.org/" + new string('x', 1800);
        var urlJson = Json($$$"""
            {"machine":{"id":"cab","name":"N","color":0,"tasks":[{"id":"t","title":"x","url":"{{{overlongUrl}}}"}],"round":null}}
            """);
        await Assert.ThrowsAsync<InvalidEditException>(() => test.ApplyPutAsync(target, urlJson));

        var deep = new string('[', 34) + new string(']', 34);
        var deepSession = Json($$$"""
            {"machine":{"id":"cab","name":"N","color":0,"tasks":[{"id":"t","title":"x","url":"https://example.org/1"}],"round":{"number":1,"boxes":[{"id":"b","taskId":"t","opened":false}]}},"session":{"mode":"single","drawn":[],"queue":[],"current":"","served":[],"roundId":"b","rosterKey":"k","students":[],"deep":{{{deep}}}}}
            """);
        await Assert.ThrowsAsync<InvalidEditException>(() => test.ApplyPutAsync(target, deepSession));
    }

    [Fact]
    public async Task TimerVariantsRoundTripAndGuardsRejectRemovalAndAbsentInitialization()
    {
        await using var test = await CabinetTestDb.CreateAsync();
        var target = new Target("timer");
        var stopped = Json("""
            {"status":"stopped","settings":{"mode":"single","workMs":300000,"restMs":60000,"count":3,"sound":true}}
            """);
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            test.ApplyPutAsync(target, stopped, expected: "absent"));
        await test.ApplyPutAsync(target, stopped, expected: Guid.NewGuid().ToString("D"));
        await test.CommitAsync();
        AssertJsonEqual(stopped, (await test.ReadAsync(target))[target]);

        var running = Json("""
            {"status":"running","settings":{"mode":"interval","workMs":90000,"restMs":45000,"count":3,"sound":false},
             "phase":"rest","round":2,"deadlineMs":1100000}
            """);
        await test.ApplyPutAsync(target, running, expected: Guid.NewGuid().ToString("D"));
        await test.CommitAsync();
        AssertJsonEqual(running, (await test.ReadAsync(target))[target]);

        var paused = Json("""
            {"status":"paused","settings":{"mode":"interval","workMs":90000,"restMs":45000,"count":3,"sound":false},
             "phase":"rest","round":2,"remainingMs":45000}
            """);
        await test.ApplyPutAsync(target, paused, expected: Guid.NewGuid().ToString("D"));
        await test.CommitAsync();
        AssertJsonEqual(paused, (await test.ReadAsync(target))[target]);

        var finished = Json("""
            {"status":"finished","settings":{"mode":"interval","workMs":90000,"restMs":45000,"count":3,"sound":false}}
            """);
        await test.ApplyPutAsync(target, finished, expected: Guid.NewGuid().ToString("D"));
        await test.CommitAsync();
        AssertJsonEqual(finished, (await test.ReadAsync(target))[target]);

        await Assert.ThrowsAsync<InvalidEditException>(() => test.ApplyRemoveAsync(target));

        await using var replacing = await CabinetTestDb.CreateAsync();
        await replacing.ApplyPutAsync(new Target("timer"), stopped, expected: "absent", replacing: true);
        await replacing.CommitAsync();
        Assert.Single(await replacing.ReadAsync(new Target("timer")));
    }

    [Theory]
    [InlineData("""{"status":"running","settings":{"mode":"single","workMs":1000,"restMs":0,"count":1,"sound":true},"phase":"work","round":2,"deadlineMs":1000}""")]
    [InlineData("""{"status":"running","settings":{"mode":"interval","workMs":1000,"restMs":0,"count":2,"sound":true},"phase":"rest","round":1,"deadlineMs":1000}""")]
    [InlineData("""{"status":"running","settings":{"mode":"interval","workMs":1000,"restMs":1000,"count":2,"sound":true},"phase":"rest","round":2,"deadlineMs":1000}""")]
    [InlineData("""{"status":"stopped","settings":{"mode":"single","workMs":0,"restMs":0,"count":1,"sound":true}}""")]
    [InlineData("""{"status":"stopped","settings":{"mode":"single","workMs":1000,"restMs":0,"count":0,"sound":true}}""")]
    [InlineData("""{"status":"stopped","settings":{"mode":"single","workMs":1000,"restMs":0,"count":1,"sound":true,"extra":1}}""")]
    [InlineData("""{"status":"paused","settings":{"mode":"single","workMs":1000,"restMs":0,"count":1,"sound":true},"phase":"work","round":1,"remainingMs":0}""")]
    [InlineData("""{"status":"running","settings":{"mode":"single","workMs":1000,"restMs":0,"count":1,"sound":true},"phase":"work","round":1,"remainingMs":1000}""")]
    [InlineData("""{"status":"stopped","settings":{"mode":"single","workMs":1000,"restMs":0,"count":1,"sound":true},"phase":"work"}""")]
    [InlineData("""{"status":"stopped","settings":{"mode":"single","workMs":1000,"restMs":0,"count":9007199254740992,"sound":true}}""")]
    public async Task InvalidTimerValuesAreRejected(string json)
    {
        await using var test = await CabinetTestDb.CreateAsync();
        var target = new Target("timer");
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            test.ApplyPutAsync(target, Json(json), expected: Guid.NewGuid().ToString("D")));
        Assert.Equal(0, await test.Db.Set<CabinetTimerRow>().CountAsync(Token));
    }

    [Fact]
    public async Task InvalidEditDoesNotPartiallyApplyEarlierValidChanges()
    {
        await using var test = await CabinetTestDb.CreateAsync();
        var cabinet = new Target("cabinet", CabinetId);
        var timer = new Target("timer");
        var changes = new Dictionary<Target, Mutation>
        {
            [cabinet] = new(cabinet, "absent", Json(FullCabinetJson())),
            [timer] = new(timer, Guid.NewGuid().ToString("D"), Json("""{"status":"stopped"}""")),
        };
        var edit = new Edit(test.WorkspaceId, Guid.NewGuid(), false,
            changes.Keys.ToHashSet(), changes);
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            new CabinetsStore(test.Db, test.Protector).ApplyAsync(edit, Token));
        await test.CommitAsync();
        Assert.Equal(0, await test.Db.Set<CabinetRecordRow>().CountAsync(Token));
        Assert.Equal(0, await test.Db.Set<CabinetTaskRow>().CountAsync(Token));
        Assert.Equal(0, await test.Db.Set<CabinetTimerRow>().CountAsync(Token));
    }

    [Fact]
    public async Task TargetValidationAndUnrelatedKindsAreIgnored()
    {
        await using var test = await CabinetTestDb.CreateAsync();
        foreach (var target in new[]
                 {
                     new Target("cabinet"), new Target("cabinet", new string('x', 129)),
                     new Target("cabinet", "ok", "child"), new Target("timer", "id"),
                 })
        {
            await Assert.ThrowsAsync<InvalidEditException>(() =>
                test.ApplyPutAsync(target, Json("{}")));
        }
        var other = new Target("name", Guid.NewGuid().ToString("D"));
        var changes = new Dictionary<Target, Mutation>
        {
            [other] = new(other, "absent", Json("""{"name":null}""")),
        };
        var edit = new Edit(test.WorkspaceId, Guid.NewGuid(), false, changes.Keys.ToHashSet(), changes);
        await new CabinetsStore(test.Db, test.Protector).ApplyAsync(edit, Token);
        await test.CommitAsync();
        Assert.Empty(await test.ReadAsync(new Target("cabinet", CabinetId), new Target("timer")));
    }

    [Fact]
    public async Task ReadFiltersTargetsAndClearRemovesOnlyTheWorkspace()
    {
        var workspaceA = Guid.NewGuid();
        var workspaceB = Guid.NewGuid();
        await using var pair = await CabinetTestDb.CreatePairAsync(workspaceA, workspaceB);
        var a = pair.A;
        var b = pair.B;
        var cabinet = new Target("cabinet", CabinetId);
        var timer = new Target("timer");
        var valueA = Json(FullCabinetJson(name: "A"));
        var valueB = Json(FullCabinetJson(name: "B"));
        await a.ApplyPutAsync(cabinet, valueA);
        await a.ApplyPutAsync(timer, TimerJson(), expected: Guid.NewGuid().ToString("D"));
        await a.CommitAsync();
        await b.ApplyPutAsync(cabinet, valueB);
        await b.ApplyPutAsync(timer, TimerJson(), expected: Guid.NewGuid().ToString("D"));
        await b.CommitAsync();

        var onlyCabinet = await a.ReadAsync(cabinet);
        Assert.Single(onlyCabinet);
        AssertJsonEqual(valueA, onlyCabinet[cabinet]);
        var missing = new Target("cabinet", "missing");
        var other = new Target("game", "g");
        var none = await a.ReadAsync(missing, other);
        Assert.Empty(none);
        var both = new Dictionary<Target, object>(await a.ReadAsync(cabinet, timer));
        Assert.Equal(2, both.Count);
        AssertJsonEqual(TimerJson(), both[timer]);

        await new CabinetsStore(a.Db, a.Protector).ClearAsync(workspaceA, Token);
        await a.CommitAsync();
        Assert.Empty(await a.ReadAsync(cabinet, timer));
        Assert.Equal(0, await a.Db.Set<CabinetRecordRow>().CountAsync(row => row.WorkspaceId == workspaceA, Token));
        var bRead = await b.ReadAsync(cabinet, timer);
        Assert.Equal(2, bRead.Count);
        AssertJsonEqual(valueB, bRead[cabinet]);
    }

    [Fact]
    public async Task RelationalConstraintsRejectCrossWorkspaceAndWrongTaskAssignments()
    {
        var workspaceA = Guid.NewGuid();
        var workspaceB = Guid.NewGuid();
        await using var a = await CabinetTestDb.CreateAsync(workspaceA);
        await using var b = await CabinetTestDb.CreateAsync(workspaceB);
        var cabinet = new Target("cabinet", CabinetId);
        await a.ApplyPutAsync(cabinet, FullCabinetJson());
        await a.CommitAsync();
        var second = new Target("cabinet", "second");
        await a.ApplyPutAsync(second, FullCabinetJson("second", "second")
            .Replace("\"t1\"", "\"t3\"").Replace("\"t2\"", "\"t4\""));
        await a.CommitAsync();

        var box = await a.Db.Set<CabinetBoxRow>().AsNoTracking()
            .FirstAsync(row => row.CabinetId == CabinetId && row.BoxId == "b1", Token);
        var otherTask = await a.Db.Set<CabinetTaskRow>().AsNoTracking()
            .FirstAsync(row => row.CabinetId == "second", Token);
        var error = await Assert.ThrowsAsync<SqliteException>(() =>
            a.Db.Database.ExecuteSqlAsync(
                $"UPDATE ClassroomCabinetBoxes SET TaskId = {otherTask.TaskId} WHERE WorkspaceId = {workspaceA} AND CabinetId = {CabinetId} AND BoxId = {box.BoxId}",
                Token));
        Assert.Equal(787, error.SqliteExtendedErrorCode);

        var duplicateTask = await a.Db.Set<CabinetBoxRow>().AsNoTracking()
            .FirstAsync(row => row.CabinetId == CabinetId && row.BoxId == "b2", Token);
        var unique = await Assert.ThrowsAsync<SqliteException>(() =>
            a.Db.Database.ExecuteSqlAsync(
                $"UPDATE ClassroomCabinetBoxes SET TaskId = {duplicateTask.TaskId} WHERE WorkspaceId = {workspaceA} AND CabinetId = {CabinetId} AND BoxId = {box.BoxId}",
                Token));
        Assert.Equal(2067, unique.SqliteExtendedErrorCode);

        var foreign = await Assert.ThrowsAsync<SqliteException>(() =>
            a.Db.Database.ExecuteSqlAsync(
                $"UPDATE ClassroomCabinetTasks SET WorkspaceId = {workspaceB} WHERE WorkspaceId = {workspaceA} AND CabinetId = {CabinetId} AND TaskId = 't1'",
                Token));
        Assert.Equal(787, foreign.SqliteExtendedErrorCode);

        var badRound = await Assert.ThrowsAsync<SqliteException>(() =>
            a.Db.Database.ExecuteSqlAsync(
                $"UPDATE ClassroomCabinetSessions SET RoundId = 'missing' WHERE WorkspaceId = {workspaceA} AND CabinetId = {CabinetId}",
                Token));
        Assert.Equal(787, badRound.SqliteExtendedErrorCode);
    }

    [Fact]
    public async Task TamperedCiphertextFailsRead()
    {
        await using var test = await CabinetTestDb.CreateAsync();
        var target = new Target("cabinet", CabinetId);
        await test.ApplyPutAsync(target, FullCabinetJson());
        await test.CommitAsync();
        var row = await test.Db.Set<CabinetRecordRow>().SingleAsync(Token);
        row.NameCipher = row.NameCipher.ToArray();
        row.NameCipher[^1] ^= 0xFF;
        await test.CommitAsync();
        await Assert.ThrowsAnyAsync<CryptographicException>(() => test.ReadAsync(target));
    }

    private static string FullCabinetJson(string name = "Zadania", string id = CabinetId)
    {
        var encodedId = JsonSerializer.Serialize(id);
        return $$"""
            {
              "machine": {
                "id": {{encodedId}},
                "name": "{{name}}",
                "color": 1,
                "tasks": [
                  {"id":"t1","title":"Zadanie","url":"https://example.org/zadanie"},
                  {"id":"t2","title":"","url":"https://example.org/2"}
                ],
                "round": {
                  "number": 1,
                  "boxes": [
                    {"id":"b1","taskId":"t2","opened":false},
                    {"id":"b2","taskId":"t1","opened":true}
                  ]
                }
              },
              "session": {
                "mode": "single",
                "drawn": ["s1"],
                "queue": [],
                "current": "s1",
                "served": [],
                "roundId": "b1",
                "rosterKey": "class:7b",
                "students": [{"id":"s1","name":"Ala","extra":"old"}],
                "fractions": {"x":1}
              }
            }
            """;
    }

    private static string TimerJson() =>
        """{"status":"stopped","settings":{"mode":"single","workMs":300000,"restMs":60000,"count":3,"sound":true}}""";

    private static JsonElement Json(string text, bool duplicates = false)
    {
        using var document = JsonDocument.Parse(text, new JsonDocumentOptions
        {
            AllowDuplicateProperties = duplicates,
            MaxDepth = 128,
        });
        return document.RootElement.Clone();
    }

    private static void AssertJsonEqual(JsonElement expected, object actual)
    {
        var serialized = actual is JsonElement element
            ? element.GetRawText()
            : JsonSerializer.Serialize(actual, WebJson);
        using var actualDocument = JsonDocument.Parse(serialized);
        Assert.True(JsonElement.DeepEquals(expected, actualDocument.RootElement),
            $"Expected: {expected.GetRawText()}\nActual: {actualDocument.RootElement.GetRawText()}");
    }

    private static void AssertJsonEqual(string expectedJson, object actual) =>
        AssertJsonEqual(Json(expectedJson), actual);

    private sealed class NoProtectionProvider : IDataProtectionProvider
    {
        public IDataProtector CreateProtector(string purpose) => throw new NotSupportedException();
    }

    private sealed class CabinetTestPair(CabinetTestDb a, CabinetTestDb b) : IAsyncDisposable
    {
        internal CabinetTestDb A { get; } = a;
        internal CabinetTestDb B { get; } = b;

        public async ValueTask DisposeAsync()
        {
            await B.DisposeAsync();
            await A.DisposeAsync();
        }
    }

    private sealed class CabinetTestDb : IAsyncDisposable
    {
        private readonly SqliteConnection _connection;
        private readonly bool _ownsConnection;

        private CabinetTestDb(Guid workspaceId, RowProtector protector, KlasowniaDbContext db,
            SqliteConnection connection, bool ownsConnection)
        {
            WorkspaceId = workspaceId;
            Protector = protector;
            Db = db;
            _connection = connection;
            _ownsConnection = ownsConnection;
        }

        internal Guid WorkspaceId { get; }
        internal RowProtector Protector { get; }
        internal KlasowniaDbContext Db { get; }

        internal static async Task<CabinetTestDb> CreateAsync(Guid? workspaceId = null)
        {
            var connection = new SqliteConnection("Data Source=:memory:");
            await connection.OpenAsync(Token);
            await MigrateAsync(connection);
            return await CreateOnConnectionAsync(connection, workspaceId ?? Guid.NewGuid(),
                ownsConnection: true);
        }

        internal static async Task<CabinetTestPair> CreatePairAsync(Guid workspaceA, Guid workspaceB)
        {
            var connection = new SqliteConnection("Data Source=:memory:");
            await connection.OpenAsync(Token);
            await MigrateAsync(connection);
            var a = await CreateOnConnectionAsync(connection, workspaceA, ownsConnection: true);
            var b = await CreateOnConnectionAsync(connection, workspaceB, ownsConnection: false);
            return new CabinetTestPair(a, b);
        }

        private static async Task<CabinetTestDb> CreateOnConnectionAsync(SqliteConnection connection,
            Guid workspaceId, bool ownsConnection)
        {
            var db = NewContext(connection);
            var result = new CabinetTestDb(workspaceId, NewProtector(workspaceId), db, connection,
                ownsConnection);
            db.Workspaces.Add(new Workspace(workspaceId) { CreatedAt = DateTimeOffset.UtcNow });
            await db.SaveChangesAsync(Token);
            db.ChangeTracker.Clear();
            return result;
        }

        private static async Task MigrateAsync(SqliteConnection connection)
        {
            await using var db = NewContext(connection);
            await db.Database.MigrateAsync(Token);
        }

        private static KlasowniaDbContext NewContext(SqliteConnection connection)
        {
            var options = new DbContextOptionsBuilder<KlasowniaDbContext>().UseSqlite(connection).Options;
            return new KlasowniaDbContext(options, new NoProtectionProvider());
        }

        private static RowProtector NewProtector(Guid workspaceId) =>
            new(workspaceId, new AesGcm(RandomNumberGenerator.GetBytes(32), 16));

        internal async Task CommitAsync()
        {
            await Db.SaveChangesAsync(Token);
            Db.ChangeTracker.Clear();
        }

        internal async Task ApplyPutAsync(Target target, string json, string expected = "absent",
            bool replacing = false)
        {
            await ApplyPutAsync(target, Json(json), expected, replacing);
        }

        internal async Task ApplyPutAsync(Target target, JsonElement value, string expected = "absent",
            bool replacing = false)
        {
            var mutation = new Mutation(target, expected, value);
            var changes = new Dictionary<Target, Mutation> { [target] = mutation };
            var edit = new Edit(WorkspaceId, Guid.NewGuid(), replacing, changes.Keys.ToHashSet(), changes);
            await new CabinetsStore(Db, Protector).ApplyAsync(edit, Token);
        }

        internal async Task ApplyRemoveAsync(Target target)
        {
            var mutation = new Mutation(target, Guid.NewGuid().ToString("D"), null);
            var changes = new Dictionary<Target, Mutation> { [target] = mutation };
            var edit = new Edit(WorkspaceId, Guid.NewGuid(), false, changes.Keys.ToHashSet(), changes);
            await new CabinetsStore(Db, Protector).ApplyAsync(edit, Token);
        }

        internal async Task<Dictionary<Target, object>> ReadAsync(params Target[] targets)
        {
            return await new CabinetsStore(Db, Protector).ReadAsync(WorkspaceId, targets.ToHashSet(),
                Token);
        }

        public async ValueTask DisposeAsync()
        {
            Protector.Dispose();
            await Db.DisposeAsync();
            if (_ownsConnection)
            {
                await _connection.DisposeAsync();
            }
        }
    }
}
