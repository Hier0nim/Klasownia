using System.Text.Json;
using Klasownia.Api.Teaching.Lessons;

namespace Klasownia.Api.Tests.Support;

internal static class SaveData
{
    internal sealed record Row(string Key, string Contents, int Version = 1);
    internal sealed record Snapshot(Guid WorkspaceId, Guid MutationId, long Generation, long BaseCursor, Row[] Documents);

    internal static Snapshot TeachingData(Guid workspaceId, long cursor = 0, long generation = 0, int classes = 0)
    {
        var ids = Enumerable.Range(1, classes).Select(i => $"legacy:{i}").ToArray();
        var index = JsonSerializer.Serialize(new { classes = ids, machines = Array.Empty<string>(), activeId = (string?)null, sources = new { } });
        return new(workspaceId, Guid.NewGuid(), generation, cursor,
        [
            new("index", index),
            new("timer", """{"mode":"single","work":5,"workSeconds":0,"rest":1,"restSeconds":0,"rounds":3,"round":1,"phase":"work","clock":{"seconds":300,"left":300,"ends":0}}"""),
            new("losik:initial", """{"id":"initial","name":"","data":{"mode":"single","drawn":[],"queue":[],"served":[],"current":""}}"""),
            new("sklady:initial", """{"id":"initial","name":"","data":{"mode":"count","count":4,"size":2,"teams":[],"locked":[]}}"""),
            new("gramy:initial", """{"id":"initial","name":"","data":{"teams":[],"matches":[],"courts":1,"duration":30,"minutes":4,"change":1,"score":true,"stage":"setup"}}"""),
            .. ids.Select(id => new Row($"class:{id}", JsonSerializer.Serialize(new { id, name = "Synthetic ę", students = Array.Empty<object>() }))),
        ]);
    }

    internal static Snapshot MixedSave(Guid id)
    {
        var snapshot = TeachingData(id);
        var rows = new List<Row>
        {
            new("index", """
                {"classes":["class1"],"machines":["set2","set1"],"activeId":"set1","sources":{"other":{"classId":"class1","label":"Label","students":[],"excluded":[]}},
                "lockerSessions":["set1"],"activities":{"losik":{"active":"initial","saved":["prev"]},"sklady":{"active":"initial","saved":["prev"]},"gramy":{"active":"initial","saved":["prev"]}},"teamDestination":"draft"}
                """),
            new("class:class1", """{"id":"class1","name":"Żółć","students":[{"id":"p","name":"Before","extra":[1,null]},{"id":"p","name":"Duplicate"}],"archived":false}"""),
            new("timer", """{"mode":"interval","work":1,"workSeconds":1,"rest":1,"restSeconds":2,"rounds":3,"round":1,"phase":"work","clock":{"seconds":61,"left":61,"ends":1000}}"""),
            new("locker:set1", """{"roundId":"first","rosterKey":"group","students":[{"id":"p","name":"Student"}],"roster":[],"guests":[],"mode":"queue","drawn":[],"queue":["p"],"served":[],"current":""}"""),
        };
        foreach (var set in new[] { "set1", "set2" })
        {
            rows.Add(new("cabinet:" + set, $$"""{"id":"{{set}}","name":"Set","color":1,"tasks":[{"id":"t","title":"Secret title","url":"https://example.org/?q=%2f"}],"round":{"number":1,"boxes":[{"id":"first","taskId":"t","opened":false}]} }"""));
        }
        foreach (var activity in new[] { "initial", "prev" })
        {
            const string roster = """{"classId":"class1","label":"Class copy","students":[{"id":"p","name":"Copied","absent":true},{"id":"guest","name":"Guest","temporary":true}],"excluded":[]}""";
            const string teams = """[{"name":"One","members":[{"id":"p","name":"Player"}]},{"name":"Two","members":[]},{"name":"Three","members":[]},{"name":"Four","members":[]}]""";
            var header = $$"""{"id":"{{activity}}","name":"Lesson","roster":{{roster}},"data": """;
            rows.Add(new("losik:" + activity, header + """{"mode":"single","queue":[],"drawn":["p"],"served":[],"current":"p"}}"""));
            rows.Add(new("sklady:" + activity, header + $$"""{"mode":"count","count":4,"size":2,"locked":["p"],"teams":{{teams}} } }"""));
            rows.Add(new("gramy:" + activity, header + $$"""
                {"teams":{{teams}},"matches":[
                {"a":0,"b":1,"slot":1,"court":1,"score":[1,2],"clock":{"seconds":60,"left":0,"ends":0},"done":true,"started":true,"teams":[{"name":"Historic","members":[]},{"name":"Other","members":[]}]},
                {"a":2,"b":3,"slot":1,"court":2,"score":[2,0],"clock":{"seconds":60,"left":30,"ends":123456789},"done":false,"started":true,"teams":[{"name":"At start","members":[]},{"name":"Visitors","members":[]}]},
                {"a":0,"b":1,"slot":2,"court":1,"score":[0,0],"clock":{"seconds":60,"left":60,"ends":0},"done":false,"started":false}],
                "courts":2,"duration":30,"minutes":4,"change":1,"score":true,"stage":"live","courtChoices":{"1":2} } }
                """));
        }
        return snapshot with { Documents = rows.ToArray() };
    }

    internal static (Guid[] Participants, LessonImport.TeamIds[] Teams) CopyIds() =>
        ([Guid.NewGuid(), Guid.NewGuid()],
        [new(Guid.NewGuid(), [Guid.NewGuid()]), new(Guid.NewGuid(), []), new(Guid.NewGuid(), []), new(Guid.NewGuid(), [])]);
}
