using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Klasownia.Api;
using Klasownia.Api.Classroom;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Xunit;
using GroupService = Klasownia.Api.Classroom.Groups;

namespace Klasownia.Api.Tests.Classroom.Groups;

public sealed class GroupsTests
{
    private static CancellationToken Token => TestContext.Current.CancellationToken;

    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement.Clone();

    private static Mutation Put(Target target, string expected, string json) =>
        new(target, expected, Json(json));

    private static Mutation Remove(Target target, string expected) => new(target, expected, null);

    private static Edit MakeEdit(Guid workspaceId, IEnumerable<Mutation> mutations,
        IEnumerable<Target>? guards = null, bool replacing = false)
    {
        var map = mutations.ToDictionary(m => m.Target);
        var guarded = new HashSet<Target>(map.Keys);
        if (guards is not null)
        {
            foreach (var guard in guards)
            {
                guarded.Add(guard);
            }
        }
        return new Edit(workspaceId, Guid.NewGuid(), replacing, guarded, map);
    }

    private static Target Group(string kind, Guid groupId) => new(kind, groupId.ToString("D"));

    private static Target Profile(Guid groupId, Guid participantId) =>
        new("profile", groupId.ToString("D"), participantId.ToString("D"));

    private static Target Quick(string tool) => new("quick", tool);

    private static Target Arrangement(Guid id) => new("arrangement", id.ToString("D"));

    private static string CabinetJson(string? rosterKey, string cabinetId = "lockers")
    {
        var value = new Dictionary<string, object>
        {
            ["machine"] = new
            {
                id = cabinetId,
                name = "Skrytki",
                color = 0,
                tasks = new[] { new { id = "t1", title = "Zadanie", url = "https://example.org/1" } },
                round = new
                {
                    number = 1,
                    boxes = new[] { new { id = "b1", taskId = "t1", opened = false } },
                },
            },
        };
        if (rosterKey is not null)
        {
            value["session"] = new
            {
                mode = "single",
                drawn = Array.Empty<string>(),
                queue = Array.Empty<string>(),
                current = "",
                served = Array.Empty<string>(),
                roundId = "b1",
                rosterKey,
                students = Array.Empty<object>(),
            };
        }
        return JsonSerializer.Serialize(value);
    }

    private static string GameJson(string gameId, string? rosterClassId, string stage = "setup")
    {
        var value = new Dictionary<string, object>
        {
            ["header"] = new { id = gameId, name = "Gra" },
            ["data"] = new
            {
                teams = Array.Empty<object>(),
                matches = Array.Empty<object>(),
                courts = 1,
                duration = 30,
                minutes = 4,
                change = 1,
                score = true,
                stage,
            },
        };
        if (rosterClassId is not null)
        {
            value["roster"] = new
            {
                classId = rosterClassId,
                label = "Szybka lista",
                students = Array.Empty<object>(),
                excluded = Array.Empty<string>(),
            };
        }
        return JsonSerializer.Serialize(value);
    }

    private static IEnumerable<Mutation> ReplaceQuickGroup(Guid oldGroup, Guid oldParticipant,
        Guid newGroup, Guid newParticipant, string tool, params Mutation[] extra)
    {
        foreach (var kind in new[]
        {
            GroupTargets.Scope, GroupTargets.Lifecycle, GroupTargets.Name,
            GroupTargets.Membership, GroupTargets.Order, GroupTargets.Session,
            GroupTargets.Draw, GroupTargets.Division,
        })
        {
            yield return Remove(Group(kind, oldGroup), "present");
        }
        yield return Remove(Profile(oldGroup, oldParticipant), "present");
        yield return Put(Quick(tool), "present", JsonSerializer.Serialize(new { groupId = newGroup }));
        foreach (var change in CreateGroup(newGroup, [newParticipant], [], scope: "quick", tool: tool))
        {
            yield return change;
        }
        foreach (var change in extra)
        {
            yield return change;
        }
    }

    private static async Task CreateQuickGroupAsync(Fixture fixture, Guid groupId,
        Guid participantId, string tool)
    {
        var create = CreateGroup(groupId, [participantId], [], scope: "quick", tool: tool)
            .Append(Put(Quick(tool), "present", JsonSerializer.Serialize(new { groupId })));
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, create));
    }

    private static string[] Ids(IEnumerable<Guid> ids) => ids.Select(id => id.ToString("D")).ToArray();

    private static IEnumerable<Mutation> CreateGroup(Guid groupId, IReadOnlyList<Guid> members,
        IReadOnlyList<Guid> guests, string name = "Klasa 7", string scope = "class", string? tool = null)
    {
        yield return Put(Group("scope", groupId), "absent",
            JsonSerializer.Serialize(new { scope, tool }));
        yield return Put(Group("lifecycle", groupId), "absent", """{"state":"active"}""");
        yield return Put(Group("name", groupId), "absent",
            JsonSerializer.Serialize(new { name = scope == "quick" ? null : name }));
        yield return Put(Group("membership", groupId), "absent",
            JsonSerializer.Serialize(new { participantIds = Ids(members) }));
        yield return Put(Group("order", groupId), "absent",
            JsonSerializer.Serialize(new { participantIds = Ids(members) }));
        yield return Put(Group("session", groupId), "absent",
            JsonSerializer.Serialize(new
            {
                absentIds = Array.Empty<string>(),
                guestIds = Ids(guests),
            }));
        yield return Put(Group("draw", groupId), "absent", """{"status":"empty"}""");
        yield return Put(Group("division", groupId), "absent", """{"status":"empty"}""");
        for (var i = 0; i < members.Count; i++)
        {
            yield return Put(Profile(groupId, members[i]), "absent",
                JsonSerializer.Serialize(new { displayName = $"Osoba {i + 1}", label = i + 1, guest = false }));
        }
        for (var i = 0; i < guests.Count; i++)
        {
            yield return Put(Profile(groupId, guests[i]), "absent",
                JsonSerializer.Serialize(new
                {
                    displayName = $"Gość {i + 1}",
                    label = members.Count + i + 1,
                    guest = true,
                }));
        }
    }

    private static Target[] GuardRefs(Guid groupId) =>
    [
        Group("scope", groupId),
        Group("lifecycle", groupId),
        Group("membership", groupId),
        Group("order", groupId),
        Group("session", groupId),
        Group("draw", groupId),
        Group("division", groupId),
    ];

    [Fact]
    public async Task CreateAndReadEncryptedGroupRecords()
    {
        await using var fixture = new Fixture();
        var groupId = Guid.NewGuid();
        var p1 = Guid.NewGuid();
        var p2 = Guid.NewGuid();
        var guest = Guid.NewGuid();
        var name = "Klasa 7 prywatna";
        var changes = CreateGroup(groupId, [p1, p2], [guest], name).ToArray();
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, changes));

        var row = await fixture.Db.Set<GroupNameRow>().SingleAsync(Token);
        Assert.NotEmpty(row.NameCipher!);
        Assert.DoesNotContain(name, Encoding.UTF8.GetString(row.NameCipher!));
        var profile = await fixture.Db.Set<GroupProfileRow>()
            .SingleAsync(r => r.ParticipantId == guest, Token);
        Assert.True(profile.Guest);
        Assert.Equal(3, await fixture.Db.Set<GroupProfileRow>().CountAsync(Token));

        var result = await fixture.NewGroups().ReadAsync(fixture.WorkspaceId,
            new HashSet<Target>
            {
                Group("scope", groupId),
                Group("name", groupId),
                Group("membership", groupId),
                Group("session", groupId),
                Group("draw", groupId),
                Group("division", groupId),
                Profile(groupId, p1),
                Profile(groupId, guest),
                Quick("losik"),
                Group("scope", Guid.NewGuid()),
            }, Token);
        Assert.Equal(8, result.Count);
        using var scopeDoc = JsonDocument.Parse(JsonSerializer.Serialize(result[Group("scope", groupId)]));
        Assert.Equal("class", scopeDoc.RootElement.GetProperty("scope").GetString());
        Assert.Equal(JsonValueKind.Null, scopeDoc.RootElement.GetProperty("tool").ValueKind);
        using var nameDoc = JsonDocument.Parse(JsonSerializer.Serialize(result[Group("name", groupId)]));
        Assert.Equal(name, nameDoc.RootElement.GetProperty("name").GetString());
        using var guestDoc = JsonDocument.Parse(JsonSerializer.Serialize(result[Profile(groupId, guest)]));
        Assert.True(guestDoc.RootElement.GetProperty("guest").GetBoolean());
        Assert.Equal("Gość 1", guestDoc.RootElement.GetProperty("displayName").GetString());
        Assert.Equal(3, guestDoc.RootElement.GetProperty("label").GetInt64());
        using var drawDoc = JsonDocument.Parse(JsonSerializer.Serialize(result[Group("draw", groupId)]));
        Assert.Equal("empty", drawDoc.RootElement.GetProperty("status").GetString());
        Assert.Single(drawDoc.RootElement.EnumerateObject());
        using var divisionDoc = JsonDocument.Parse(JsonSerializer.Serialize(result[Group("division", groupId)]));
        Assert.Equal("empty", divisionDoc.RootElement.GetProperty("status").GetString());
        Assert.Single(divisionDoc.RootElement.EnumerateObject());
    }

    [Fact]
    public async Task CreateGroupRejectsMissingCoreAndStrictJsonInvalidValues()
    {
        await using var fixture = new Fixture();
        var groupId = Guid.NewGuid();
        var p1 = Guid.NewGuid();
        var changes = CreateGroup(groupId, [p1], []).ToList();
        changes.RemoveAll(m => m.Target.Kind == "draw");
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            fixture.NewGroups().ApplyAsync(MakeEdit(fixture.WorkspaceId, changes), Token));

        var badName = CreateGroup(groupId, [p1], [])
            .Select(m => m.Target.Kind == "name"
                ? Put(m.Target, "absent", """{"name":" leading"}""")
                : m).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            fixture.NewGroups().ApplyAsync(MakeEdit(fixture.WorkspaceId, badName), Token));

        var unknownField = CreateGroup(groupId, [p1], [])
            .Select(m => m.Target.Kind == "profile"
                ? Put(m.Target, "absent", """{"displayName":"A","label":1,"guest":false,"extra":1}""")
                : m).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            fixture.NewGroups().ApplyAsync(MakeEdit(fixture.WorkspaceId, unknownField), Token));

        var duplicateKey = CreateGroup(groupId, [p1], [])
            .Select(m => m.Target.Kind == "scope"
                ? Put(m.Target, "absent", """{"scope":"class","scope":"named","tool":null}""")
                : m).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            fixture.NewGroups().ApplyAsync(MakeEdit(fixture.WorkspaceId, duplicateKey), Token));

        var nonCanonical = CreateGroup(groupId, [p1], [])
            .Select(m => m.Target.Kind == "membership"
                ? Put(m.Target, "absent", JsonSerializer.Serialize(new
                {
                    participantIds = new[] { p1.ToString("D").ToUpperInvariant() },
                }))
                : m).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            fixture.NewGroups().ApplyAsync(MakeEdit(fixture.WorkspaceId, nonCanonical), Token));
    }

    [Fact]
    public async Task DrawDivisionProfileAndTeamRules()
    {
        await using var fixture = new Fixture();
        var groupId = Guid.NewGuid();
        var p1 = Guid.NewGuid();
        var p2 = Guid.NewGuid();
        var guest = Guid.NewGuid();
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, CreateGroup(groupId, [p1, p2], [guest])));

        var drawTarget = Group("draw", groupId);
        var drawJson = JsonSerializer.Serialize(new
        {
            status = "realized",
            winnerId = p1.ToString("D"),
            queue = Ids([p2, guest]),
            noRepeat = 0,
        });
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
            [Put(drawTarget, "present", drawJson)], GuardRefs(groupId)));

        var draw = await fixture.ReadAsync(drawTarget);
        Assert.Equal("realized", draw.GetProperty("status").GetString());
        Assert.False(draw.TryGetProperty("mode", out _));

        var outsider = Guid.NewGuid();
        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId,
            [Put(drawTarget, "present", JsonSerializer.Serialize(new
            {
                status = "realized",
                winnerId = outsider.ToString("D"),
                queue = Ids([guest]),
                noRepeat = 0,
            }))], GuardRefs(groupId)), Token));

        var divisionTarget = Group("division", groupId);
        var team1 = Guid.NewGuid();
        var team2 = Guid.NewGuid();
        var divisionJson = JsonSerializer.Serialize(new
        {
            status = "realized",
            mode = "count",
            value = 2,
            teams = new object[]
            {
                new { teamId = team1, participantIds = Ids([p1, p2]), name = "", color = 0 },
                new { teamId = team2, participantIds = Ids([guest]) },
            },
            pins = Ids([p1]),
        });
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
            [Put(divisionTarget, "present", divisionJson)], GuardRefs(groupId)));
        var division = await fixture.ReadAsync(divisionTarget);
        Assert.Equal("realized", division.GetProperty("status").GetString());
        Assert.Equal("", division.GetProperty("teams")[0].GetProperty("name").GetString());
        Assert.Equal(0, division.GetProperty("teams")[0].GetProperty("color").GetInt32());
        Assert.False(division.GetProperty("teams")[1].TryGetProperty("name", out _));

        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId,
            [Put(divisionTarget, "present", JsonSerializer.Serialize(new
            {
                status = "realized",
                mode = "count",
                value = 2,
                teams = new object[]
                {
                    new { teamId = team1, participantIds = Ids([p1]) },
                    new { teamId = team2, participantIds = Ids([p1, guest]) },
                },
                pins = Ids([p1]),
            }))], GuardRefs(groupId)), Token));
    }

    [Fact]
    public async Task GuestRemovalPreservesTurnsAndTeammatesWhileAttendanceChangesAsync()
    {
        await using var fixture = new Fixture();
        var group = Guid.NewGuid();
        var leaving = Guid.NewGuid();
        var staying = Guid.NewGuid();
        var returning = Guid.NewGuid();
        var guest = Guid.NewGuid();
        var left = Guid.NewGuid();
        var right = Guid.NewGuid();
        var draw = Group("draw", group);
        var division = Group("division", group);
        var session = Group("session", group);
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
            CreateGroup(group, [leaving, staying, returning], [guest])));

        var capture = new { participantId = guest, displayName = "Gość 1", label = 4 };
        Mutation Teams(Guid[] first, Guid[] second, bool removed = true)
        {
            var value = new Dictionary<string, object>
            {
                ["status"] = "realized",
                ["mode"] = "count",
                ["value"] = 2,
                ["teams"] = new[]
                {
                    new { teamId = left, participantIds = first },
                    new { teamId = right, participantIds = second },
                },
                ["pins"] = Ids([staying]),
            };
            if (removed)
            {
                value["captured"] = new[] { new { capture.participantId, capture.displayName, capture.label, guest = true } };
            }
            return Put(division, "present", JsonSerializer.Serialize(value));
        }
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
        [
            Put(session, "present", JsonSerializer.Serialize(new { absentIds = Ids([returning]), guestIds = Ids([guest]) })),
            Put(draw, "present", JsonSerializer.Serialize(new
            {
                status = "realized", winnerId = guest, queue = Ids([leaving, staying]), noRepeat = 1,
            })),
            Teams([leaving, guest], [staying], removed: false),
        ], GuardRefs(group)));

        Edit Change(Guid[] queue, Mutation teams) => MakeEdit(fixture.WorkspaceId,
        [
            Put(session, "present", JsonSerializer.Serialize(new { absentIds = Ids([leaving]), guestIds = Ids([]) })),
            Remove(Profile(group, guest), "present"),
            Put(draw, "present", JsonSerializer.Serialize(new
            {
                status = "realized", winnerId = guest, queue, noRepeat = 1, captured = new[] { capture },
            })),
            teams,
        ], GuardRefs(group));
        var valid = Teams([guest, returning], [staying]);
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            fixture.NewGroups().ApplyAsync(Change([returning, staying], valid), Token));
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            fixture.NewGroups().ApplyAsync(Change([staying, returning], Teams([guest, staying], [returning])), Token));
        await fixture.ApplyAsync(Change([staying, returning], valid));
        var result = await fixture.ReadAsync(draw);
        Assert.Equal(guest, result.GetProperty("winnerId").GetGuid());
        Assert.Equal(returning, result.GetProperty("queue")[1].GetGuid());
        var teams = (await fixture.ReadAsync(division)).GetProperty("teams");
        Assert.Equal(returning, teams[0].GetProperty("participantIds")[1].GetGuid());
        Assert.Equal(staying, teams[1].GetProperty("participantIds")[0].GetGuid());
    }

    [Fact]
    public async Task ListRefreshKeepsTeamPositionsAndCannotRewriteClassHistoryAsync()
    {
        foreach (var list in new[] { true, false })
        {
            await using var fixture = new Fixture();
            var groupId = Guid.NewGuid();
            var target = Group("division", groupId);
            var removed = Guid.NewGuid();
            var kept = Guid.NewGuid();
            var other = Guid.NewGuid();
            var added = Guid.NewGuid();
            var left = Guid.NewGuid();
            var right = Guid.NewGuid();
            await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, CreateGroup(groupId,
                [removed, kept, other], [], scope: list ? "named" : "class", tool: list ? "sklady" : null)));
            Mutation Teams(Guid first, Guid second) => Put(target, "present", JsonSerializer.Serialize(new
            {
                status = "realized",
                mode = "count",
                value = 2,
                teams = new[]
                {
                    new { teamId = left, participantIds = Ids([first, second]) },
                    new { teamId = right, participantIds = Ids([other]) },
                },
                pins = Ids([kept]),
            }));
            await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, [Teams(removed, kept)], GuardRefs(groupId)));
            var next = JsonSerializer.Serialize(new { participantIds = Ids([kept, other, added]) });
            Edit Change(Mutation division) => MakeEdit(fixture.WorkspaceId,
            [
                Remove(Profile(groupId, removed), "present"),
                Put(Profile(groupId, added), "absent", """{"displayName":"Ada","label":4,"guest":false}"""),
                Put(Group("order", groupId), "present", next),
                Put(Group("membership", groupId), "present", next),
                division,
            ], GuardRefs(groupId));
            await Assert.ThrowsAsync<InvalidEditException>(() =>
                fixture.NewGroups().ApplyAsync(Change(Teams(added, kept)), Token));
            if (list)
            {
                await fixture.ApplyAsync(Change(Teams(kept, added)));
                var saved = await fixture.ReadAsync(target);
                Assert.Equal(added, saved.GetProperty("teams")[0].GetProperty("participantIds")[1].GetGuid());
            }
            else
            {
                await Assert.ThrowsAsync<InvalidEditException>(() =>
                    fixture.NewGroups().ApplyAsync(Change(Teams(kept, added)), Token));
            }
        }
    }

    [Fact]
    public async Task QuickSlotLinksFollowScopeTransitions()
    {
        await using var fixture = new Fixture();
        await fixture.SeedQuicksAsync();
        var groupId = Guid.NewGuid();
        var p1 = Guid.NewGuid();
        var quickTarget = Quick("losik");
        var create = CreateGroup(groupId, [p1], [], scope: "quick", tool: "losik")
            .Select(m => m.Target.Kind == "name"
                ? Put(m.Target, "absent", """{"name":null}""")
                : m)
            .Append(Put(quickTarget, "present", JsonSerializer.Serialize(new
            {
                groupId = groupId.ToString("D"),
            })));
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, create));
        var quick = await fixture.ReadAsync(quickTarget);
        Assert.Equal(groupId.ToString("D"), quick.GetProperty("groupId").GetString());

        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId,
            [
                Put(Group("scope", groupId), "present", """{"scope":"named","tool":"losik"}"""),
                Put(Group("name", groupId), "present", """{"name":"Lista"}"""),
            ],
            [Group("lifecycle", groupId), quickTarget]), Token));

        var nameQuick = new[]
        {
            Put(Group("scope", groupId), "present", """{"scope":"named","tool":"losik"}"""),
            Put(Group("name", groupId), "present", """{"name":"Lista"}"""),
            Put(quickTarget, "present", """{"groupId":null}"""),
        };
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, nameQuick,
            [Group("lifecycle", groupId), quickTarget]));
        var named = await fixture.ReadAsync(Group("scope", groupId));
        Assert.Equal("named", named.GetProperty("scope").GetString());
        Assert.Equal(JsonValueKind.Null, (await fixture.ReadAsync(quickTarget)).GetProperty("groupId").ValueKind);
    }

    [Fact]
    public async Task QuickTransitionsAcceptOneRelatedCabinetPutAsync()
    {
        await using var fixture = new Fixture();
        await fixture.SeedQuicksAsync();
        var groupId = Guid.NewGuid();
        var participant = Guid.NewGuid();
        var create = CreateGroup(groupId, [participant], [], scope: "quick", tool: "ocenomat")
            .Append(Put(Quick("ocenomat"), "present",
                JsonSerializer.Serialize(new { groupId })))
            .Append(Put(new Target("cabinet", "lockers"), "present",
                CabinetJson("class:" + groupId.ToString("D"))));
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, create));
        Assert.Equal(groupId.ToString("D"),
            (await fixture.ReadAsync(Quick("ocenomat"))).GetProperty("groupId").GetString());

        var nextGroup = Guid.NewGuid();
        var nextParticipant = Guid.NewGuid();
        var replace = ReplaceQuickGroup(groupId, participant, nextGroup, nextParticipant, "ocenomat",
            Put(new Target("cabinet", "lockers"), "present",
                CabinetJson("class:" + nextGroup.ToString("D"))));
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, replace));
        Assert.Equal(nextGroup.ToString("D"),
            (await fixture.ReadAsync(Quick("ocenomat"))).GetProperty("groupId").GetString());
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
        [
            Put(Group("scope", nextGroup), "present", """{"scope":"named","tool":"ocenomat"}"""),
            Put(Group("name", nextGroup), "present", """{"name":"Kółko"}"""),
            Put(Quick("ocenomat"), "present", """{"groupId":null}"""),
            Put(new Target("cabinet", "lockers"), "present", CabinetJson("class:" + nextGroup.ToString("D"))),
        ], GuardRefs(nextGroup)));
        Assert.Equal("Kółko", (await fixture.ReadAsync(Group("name", nextGroup))).GetProperty("name").GetString());
    }

    [Theory]
    [InlineData("old-key")]
    [InlineData("other-key")]
    [InlineData("non-class-key")]
    [InlineData("missing-session")]
    [InlineData("two-cabinets")]
    [InlineData("wrong-tool")]
    [InlineData("creation-wrong-key")]
    public async Task CombinedQuickTransitionsRejectUnrelatedCabinetPutsAsync(string name)
    {
        await using var fixture = new Fixture();
        await fixture.SeedQuicksAsync();
        if (name == "creation-wrong-key")
        {
            var groupId = Guid.NewGuid();
            var create = CreateGroup(groupId, [Guid.NewGuid()], [], scope: "quick", tool: "ocenomat")
                .Append(Put(Quick("ocenomat"), "present",
                    JsonSerializer.Serialize(new { groupId })))
                .Append(Put(new Target("cabinet", "lockers"), "present",
                    CabinetJson("class:" + Guid.NewGuid().ToString("D"))));
            await Assert.ThrowsAsync<InvalidEditException>(() =>
                fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, create)));
            return;
        }
        var tool = name == "wrong-tool" ? "gramy" : "ocenomat";
        var oldGroup = Guid.NewGuid();
        var oldParticipant = Guid.NewGuid();
        await CreateQuickGroupAsync(fixture, oldGroup, oldParticipant, tool);
        var newGroup = Guid.NewGuid();
        var newParticipant = Guid.NewGuid();
        var lockers = new Target("cabinet", "lockers");
        Mutation[] extra = name switch
        {
            "old-key" => [Put(lockers, "present", CabinetJson("class:" + oldGroup.ToString("D")))],
            "other-key" => [Put(lockers, "present",
                CabinetJson("class:" + Guid.NewGuid().ToString("D")))],
            "non-class-key" => [Put(lockers, "present", CabinetJson("losik"))],
            "missing-session" => [Put(lockers, "present", CabinetJson(null))],
            "two-cabinets" => [
                Put(lockers, "present", CabinetJson("class:" + newGroup.ToString("D"))),
                Put(new Target("cabinet", "other-lockers"), "present",
                    CabinetJson("class:" + newGroup.ToString("D"), "other-lockers")),
            ],
            "wrong-tool" => [Put(lockers, "present",
                CabinetJson("class:" + newGroup.ToString("D")))],
            _ => throw new InvalidOperationException(),
        };
        var replace = ReplaceQuickGroup(oldGroup, oldParticipant, newGroup, newParticipant, tool, extra);
        await Assert.ThrowsAsync<InvalidEditException>(() =>
            fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, replace)));
    }

    [Theory]
    [InlineData("attached")]
    [InlineData("wrong-class")]
    [InlineData("live-stage")]
    [InlineData("no-roster")]
    public async Task QuickReplacementRequiresAttachedSetupGameAsync(string name)
    {
        await using var fixture = new Fixture();
        await fixture.SeedQuicksAsync();
        var oldGroup = Guid.NewGuid();
        var oldParticipant = Guid.NewGuid();
        await CreateQuickGroupAsync(fixture, oldGroup, oldParticipant, "gramy");
        var newGroup = Guid.NewGuid();
        var newParticipant = Guid.NewGuid();
        var gameTarget = new Target("game", "draft");
        var game = name switch
        {
            "attached" => GameJson("draft", newGroup.ToString("D")),
            "wrong-class" => GameJson("draft", oldGroup.ToString("D")),
            "live-stage" => GameJson("draft", newGroup.ToString("D"), "live"),
            "no-roster" => GameJson("draft", null),
            _ => throw new InvalidOperationException(),
        };
        var replace = ReplaceQuickGroup(oldGroup, oldParticipant, newGroup, newParticipant,
            "gramy", Put(gameTarget, "present", game));
        if (name == "attached")
        {
            await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, replace));
        }
        else
        {
            await Assert.ThrowsAsync<InvalidEditException>(() =>
                fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, replace)));
        }
    }

    [Fact]
    public async Task CompleteGroupDeletionRequiresAllRecordsAndRemovesThem()
    {
        await using var fixture = new Fixture();
        var groupId = Guid.NewGuid();
        var p1 = Guid.NewGuid();
        var p2 = Guid.NewGuid();
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, CreateGroup(groupId, [p1, p2], [])));

        var partial = new[]
        {
            Remove(Group("scope", groupId), "present"),
            Remove(Group("lifecycle", groupId), "present"),
        };
        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId, partial, [Group("membership", groupId), Group("session", groupId)]), Token));

        var all = new List<Mutation>
        {
            Remove(Group("scope", groupId), "present"),
            Remove(Group("lifecycle", groupId), "present"),
            Remove(Group("name", groupId), "present"),
            Remove(Group("membership", groupId), "present"),
            Remove(Group("order", groupId), "present"),
            Remove(Group("session", groupId), "present"),
            Remove(Group("draw", groupId), "present"),
            Remove(Group("division", groupId), "present"),
            Remove(Profile(groupId, p1), "present"),
            Remove(Profile(groupId, p2), "present"),
        };
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, all, GuardRefs(groupId)));
        Assert.Empty(await fixture.NewGroups().ReadAsync(fixture.WorkspaceId,
            new HashSet<Target> { Group("scope", groupId), Profile(groupId, p1) }, Token));
    }

    [Fact]
    public async Task ArrangementCopiesActiveDivisionAndIsImmutable()
    {
        await using var fixture = new Fixture();
        var groupId = Guid.NewGuid();
        var p1 = Guid.NewGuid();
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, CreateGroup(groupId, [p1], [])));
        var teamId = Guid.NewGuid();
        var divisionJson = JsonSerializer.Serialize(new
        {
            status = "realized",
            mode = "count",
            value = 1,
            teams = new object[] { new { teamId, participantIds = Ids([p1]) } },
            pins = Array.Empty<string>(),
        });
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
            [Put(Group("division", groupId), "present", divisionJson)], GuardRefs(groupId)));

        var arrangementId = Guid.NewGuid();
        var arrangementJson = JsonSerializer.Serialize(new
        {
            name = "Kopia",
            sourceGroupId = groupId.ToString("D"),
            division = JsonSerializer.Deserialize<JsonElement>(divisionJson),
            people = new object[]
            {
                new
                {
                    participantId = p1.ToString("D"),
                    displayName = "Osoba 1",
                    label = 1,
                    guest = false,
                },
            },
        });
        var guards = new Target[]
        {
            Group("division", groupId),
            Group("lifecycle", groupId),
            Profile(groupId, p1),
        };
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
            [Put(Arrangement(arrangementId), "absent", arrangementJson)], guards));
        var read = await fixture.ReadAsync(Arrangement(arrangementId));
        Assert.Equal("Kopia", read.GetProperty("name").GetString());
        Assert.Equal(teamId.ToString("D"), read.GetProperty("division")
            .GetProperty("teams")[0].GetProperty("teamId").GetString());

        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId,
            [Put(Arrangement(arrangementId), "present", arrangementJson)], guards), Token));

        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
            [Remove(Arrangement(arrangementId), "present")]));
        Assert.Empty(await fixture.NewGroups().ReadAsync(fixture.WorkspaceId,
            new HashSet<Target> { Arrangement(arrangementId) }, Token));
    }

    [Fact]
    public async Task ReplacementValidatesCompleteGraphAndWritesRecords()
    {
        await using var fixture = new Fixture();
        var groupId = Guid.NewGuid();
        var p1 = Guid.NewGuid();
        var p2 = Guid.NewGuid();
        var quickNull = GroupTargets.Tools.Select(tool =>
            Put(Quick(tool), "absent", """{"groupId":null}"""));
        var full = CreateGroup(groupId, [p1], [p2]).Concat(quickNull).ToArray();
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, full, replacing: true));
        Assert.Equal("Klasa 7", (await fixture.ReadAsync(Group("name", groupId)))
            .GetProperty("name").GetString());

        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId, full.Where(m => m.Target.Kind != "draw").ToArray(), replacing: true), Token));

        var missingQuick = CreateGroup(Guid.NewGuid(), [p1], [])
            .Concat(quickNull.Where(m => m.Target.Id != "gramy")).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId, missingQuick, replacing: true), Token));

        var badOrder = CreateGroup(Guid.NewGuid(), [p1, p2], [])
            .Select(m => m.Target.Kind == "order"
                ? Put(m.Target, "absent", JsonSerializer.Serialize(new { participantIds = Ids([p1]) }))
                : m).Concat(quickNull).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId, badOrder, replacing: true), Token));

        var orphanProfile = CreateGroup(Guid.NewGuid(), [p1], [])
            .Append(Put(Profile(Guid.NewGuid(), p2), "absent",
                """{"displayName":"Extra","label":9,"guest":false}"""))
            .Concat(quickNull).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId, orphanProfile, replacing: true), Token));
    }

    [Fact]
    public async Task EncryptionTamperBlocksOnlyAffectedTargetAndCrossWorkspaceRowsAreIsolated()
    {
        await using var fixture = new Fixture();
        var groupId = Guid.NewGuid();
        var p1 = Guid.NewGuid();
        var p2 = Guid.NewGuid();
        var name = "Klasa 7";
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, CreateGroup(groupId, [p1, p2], [], name)));

        var profiles = await fixture.Db.Set<GroupProfileRow>().OrderBy(r => r.Label).ToListAsync(Token);
        var swappedCipher = profiles[0].DisplayNameCipher.ToArray();
        await fixture.Db.Database.ExecuteSqlAsync(
            $"UPDATE GroupProfiles SET DisplayNameCipher = {swappedCipher} WHERE ParticipantId = {p2}", Token);

        var groups = fixture.NewGroups();
        var read = await groups.ReadAsync(fixture.WorkspaceId, new HashSet<Target>
        {
            Group("scope", groupId),
            Group("name", groupId),
        }, Token);
        Assert.Equal(2, read.Count);
        var good = await groups.ReadAsync(fixture.WorkspaceId,
            new HashSet<Target> { Profile(groupId, p1) }, Token);
        Assert.Single(good);
        await Assert.ThrowsAnyAsync<CryptographicException>(() =>
            groups.ReadAsync(fixture.WorkspaceId, new HashSet<Target> { Profile(groupId, p2) }, Token));

        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
            [Put(Group("name", groupId), "present", JsonSerializer.Serialize(new { name = "Nowa" }))],
            [Group("scope", groupId), Group("lifecycle", groupId)]));

        var otherWorkspace = await fixture.CreateWorkspaceAsync();
        var error = await Assert.ThrowsAsync<SqliteException>(() => fixture.Db.Database.ExecuteSqlAsync(
            $"UPDATE GroupProfiles SET WorkspaceId = {otherWorkspace} WHERE ParticipantId = {p1}", Token));
        Assert.Equal(787, error.SqliteExtendedErrorCode);

        var otherGroup = Guid.NewGuid();
        using var otherProtector = fixture.NewProtector(otherWorkspace);
        var otherGroups = new GroupService(fixture.Db, otherProtector);
        await otherGroups.ApplyAsync(MakeEdit(otherWorkspace,
            CreateGroup(otherGroup, [Guid.NewGuid()], []), replacing: false), Token);
        await fixture.Db.SaveChangesAsync(Token);
        fixture.Db.ChangeTracker.Clear();
        await groups.ClearAsync(fixture.WorkspaceId, Token);
        fixture.Db.ChangeTracker.Clear();
        Assert.Equal(0, await fixture.Db.Set<GroupScopeRow>()
            .CountAsync(r => r.WorkspaceId == fixture.WorkspaceId, Token));
        Assert.Equal(1, await fixture.Db.Set<GroupScopeRow>()
            .CountAsync(r => r.WorkspaceId == otherWorkspace, Token));
    }


    [Fact]
    public async Task ReplacementValidatesQuickLinksAttendeesLabelsAndTeams()
    {
        await using var fixture = new Fixture();
        var groupId = Guid.NewGuid();
        var p1 = Guid.NewGuid();
        var p2 = Guid.NewGuid();
        var quickNull = GroupTargets.Tools.Where(tool => tool != "losik").Select(tool =>
            Put(Quick(tool), "absent", """{"groupId":null}"""));
        var quickLosik = Put(Quick("losik"), "absent",
            JsonSerializer.Serialize(new { groupId = groupId.ToString("D") }));
        var quickGroup = CreateGroup(groupId, [p1], [], scope: "quick", tool: "losik")
            .Select(m => m.Target.Kind == "name" ? Put(m.Target, "absent", """{"name":null}""") : m);
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
            quickGroup.Concat(quickNull).Append(quickLosik).ToArray(), replacing: true));

        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId,
            quickGroup.Concat(quickNull).Append(
                Put(Quick("losik"), "absent", """{"groupId":null}""")).ToArray(),
            replacing: true), Token));

        var classGroup = Guid.NewGuid();
        var baseGroup = CreateGroup(classGroup, [p1, p2], []).ToArray();
        var quickAllNull = GroupTargets.Tools.Select(tool =>
            Put(Quick(tool), "absent", """{"groupId":null}""")).ToArray();

        var guestInMembership = baseGroup.Concat(quickAllNull).Select(m =>
            m.Target.Kind == "session"
                ? Put(m.Target, "absent", JsonSerializer.Serialize(new
                {
                    absentIds = Array.Empty<string>(),
                    guestIds = Ids([p1]),
                }))
                : m).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId, guestInMembership, replacing: true), Token));

        var duplicateLabel = baseGroup.Concat(quickAllNull).Select(m =>
            m.Target.Kind == "profile" && m.Target.Child == p2.ToString("D")
                ? Put(m.Target, "absent", """{"displayName":"Osoba 2","label":1,"guest":false}""")
                : m).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId, duplicateLabel, replacing: true), Token));

        var guestProfileMismatch = CreateGroup(classGroup, [p1], [p2]).Concat(quickAllNull)
            .Select(m => m.Target.Kind == "profile" && m.Target.Child == p2.ToString("D")
                ? Put(m.Target, "absent", """{"displayName":"Gość","label":2,"guest":false}""")
                : m).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId, guestProfileMismatch, replacing: true), Token));

        var outsider = Guid.NewGuid();
        var teamId = Guid.NewGuid();
        var badTeam = baseGroup.Concat(quickAllNull).Select(m =>
            m.Target.Kind == "division"
                ? Put(m.Target, "absent", JsonSerializer.Serialize(new
                {
                    status = "realized",
                    mode = "count",
                    value = 1,
                    teams = new object[]
                    {
                        new { teamId, participantIds = Ids([p1, outsider]) },
                    },
                    pins = Array.Empty<string>(),
                }))
                : m).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId, badTeam, replacing: true), Token));

        var liveCaptureDraw = CreateGroup(classGroup, [p1], []).Concat(quickAllNull).Select(m =>
            m.Target.Kind == "draw"
                ? Put(m.Target, "absent", JsonSerializer.Serialize(new
                {
                    status = "realized",
                    winnerId = p1.ToString("D"),
                    queue = Array.Empty<string>(),
                    noRepeat = 0,
                    captured = new object[]
                    {
                        new { participantId = p1.ToString("D"), displayName = "Osoba 1", label = 1 },
                    },
                }))
                : m).ToArray();
        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId, liveCaptureDraw, replacing: true), Token));
    }

    [Fact]
    public async Task RemovingDrawReferencedProfileRequiresMatchingCapture()
    {
        await using var fixture = new Fixture();
        var groupId = Guid.NewGuid();
        var p1 = Guid.NewGuid();
        var p2 = Guid.NewGuid();
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId, CreateGroup(groupId, [p1, p2], [])));
        var drawTarget = Group("draw", groupId);
        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
            [Put(drawTarget, "present", JsonSerializer.Serialize(new
            {
                status = "realized",
                winnerId = p1.ToString("D"),
                queue = Ids([p2]),
                noRepeat = 0,
            }))], GuardRefs(groupId)));

        var rosterChange = new[]
        {
            Put(Group("membership", groupId), "present",
                JsonSerializer.Serialize(new { participantIds = Ids([p2]) })),
            Put(Group("order", groupId), "present",
                JsonSerializer.Serialize(new { participantIds = Ids([p2]) })),
            Remove(Profile(groupId, p1), "present"),
        };
        await Assert.ThrowsAsync<InvalidEditException>(() => fixture.NewGroups().ApplyAsync(MakeEdit(
            fixture.WorkspaceId,
            rosterChange.Append(Put(drawTarget, "present", JsonSerializer.Serialize(new
            {
                status = "realized",
                winnerId = p1.ToString("D"),
                queue = Ids([p2]),
                noRepeat = 0,
            }))).ToArray(), GuardRefs(groupId)), Token));

        await fixture.ApplyAsync(MakeEdit(fixture.WorkspaceId,
            rosterChange.Append(Put(drawTarget, "present", JsonSerializer.Serialize(new
            {
                status = "realized",
                winnerId = p1.ToString("D"),
                queue = Ids([p2]),
                noRepeat = 0,
                captured = new object[]
                {
                    new { participantId = p1.ToString("D"), displayName = "Osoba 1", label = 1 },
                },
            }))).ToArray(), GuardRefs(groupId)));
        var draw = await fixture.ReadAsync(drawTarget);
        Assert.Equal(p1.ToString("D"),
            draw.GetProperty("captured")[0].GetProperty("participantId").GetString());
    }

    private sealed class Fixture : IAsyncDisposable
    {
        private readonly SqliteConnection _connection;
        private readonly EphemeralDataProtectionProvider _provider = new();
        internal KlasowniaDbContext Db { get; }
        internal Workspace Workspace { get; }
        internal RowProtector Protector { get; }
        internal Guid WorkspaceId => Workspace.Id;

        internal Fixture()
        {
            _connection = new SqliteConnection("Data Source=:memory:");
            _connection.Open();
            Db = new KlasowniaDbContext(
                new DbContextOptionsBuilder<KlasowniaDbContext>().UseSqlite(_connection).Options, _provider);
            Db.Database.Migrate();
            Workspace = new Workspace(Guid.NewGuid())
            {
                Cursor = 1,
                CreatedAt = DateTimeOffset.UtcNow,
            };
            Db.Workspaces.Add(Workspace);
            Db.SaveChanges();
            Protector = Db.ProtectRows(Workspace, firstWrite: true);
            Db.SaveChanges();
        }

        internal GroupService NewGroups() => new(Db, Protector);

        internal async Task ApplyAsync(Edit edit)
        {
            await NewGroups().ApplyAsync(edit, Token);
            await Db.SaveChangesAsync(Token);
            Db.ChangeTracker.Clear();
        }

        internal async Task<JsonElement> ReadAsync(Target target)
        {
            var result = await NewGroups().ReadAsync(WorkspaceId, new HashSet<Target> { target }, Token);
            return JsonDocument.Parse(JsonSerializer.Serialize(result[target])).RootElement.Clone();
        }

        internal async Task SeedQuicksAsync()
        {
            Db.Set<GroupQuickRow>().AddRange(GroupTargets.Tools.Select(tool => new GroupQuickRow
            {
                WorkspaceId = WorkspaceId,
                Tool = tool,
            }));
            await Db.SaveChangesAsync(Token);
            Db.ChangeTracker.Clear();
        }

        internal async Task<Guid> CreateWorkspaceAsync()
        {
            var workspace = new Workspace(Guid.NewGuid())
            {
                Cursor = 1,
                CreatedAt = DateTimeOffset.UtcNow,
            };
            Db.Workspaces.Add(workspace);
            await Db.SaveChangesAsync(Token);
            return workspace.Id;
        }

        internal RowProtector NewProtector(Guid workspaceId)
        {
            var workspace = Db.Workspaces.Single(w => w.Id == workspaceId);
            var protector = Db.ProtectRows(workspace, firstWrite: true);
            Db.SaveChanges();
            return protector;
        }

        public async ValueTask DisposeAsync()
        {
            Protector.Dispose();
            await Db.DisposeAsync();
            _connection.Dispose();
        }
    }
}
