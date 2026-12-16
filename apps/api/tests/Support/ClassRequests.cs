using System.Text;
using System.Text.Json;
using static Klasownia.Api.Tests.Support.BrowserRequests;
using static Klasownia.Api.Tests.Support.SyncRequests;

namespace Klasownia.Api.Tests.Support;

internal static class ClassRequests
{
    internal const string ClassCreate = SyncPath + "/classes/create";
    internal const string ClassRename = SyncPath + "/classes/rename-pupil";
    internal const string ClassDelete = SyncPath + "/classes/delete";
    internal const string ClassSource = "private-class-source-a19c";
    internal const string ClassName = "  Żółć 🦉 class-name-e91e  ";
    internal const string ClassExtra = "nested-class-extra-b3a1";

    internal static string ClassBody(Guid workspaceId, Guid deviceId, Guid mutationId, int position = 0, int baseCursor = 1) =>
        JsonSerializer.Serialize(new
        {
            workspaceId,
            deviceId,
            mutationId,
            generation = 0,
            baseCursor,
            classId = Guid.NewGuid(),
            position,
            sourceId = ClassSource + position,
            name = ClassName,
            archived = false,
            extensions = new { classId = "original", extra = new { preferences = ClassExtra } },
            pupils = new object[]
            {
                new { pupilId = Guid.NewGuid(), name = ClassName, sourceId = ClassSource, temporary = false,
                    absent = true, extensions = new { pupilId = "opaque", theme = ClassExtra, tags = new int?[] { 1, null } } },
                new { pupilId = Guid.NewGuid(), name = ClassName, sourceId = ClassSource },
            },
        });

    internal static Task<HttpResponseMessage> PostClassAsync(HttpClient client, string body) =>
        client.PostAsync(ClassCreate, new StringContent(body, Encoding.UTF8, "application/json"), Token);
}
