using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Teaching.TeachingWrite;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Teams;

internal static class TeamWrites
{
    internal sealed record DivisionSettings(Guid LessonId, string Mode, int Count, int Size);
    internal sealed record RenameTeam(LessonTool Tool, Guid LessonId, Guid TeamId, string Name);
    internal sealed record PinMember(Guid LessonId, Guid TeamId, Guid MemberId, Guid PinId);
    internal sealed record UnpinMember(Guid LessonId, Guid PinId);

    internal static async Task ConfigureAsync(TeachingWrite write, DivisionSettings input, CancellationToken token)
    {
        const LessonTool tool = LessonTool.Sklady;
        TeamImport.CheckSettings(input.Mode, input.Count, input.Size);
        await write.LessonAsync(tool, input.LessonId, token);
        var division = Live(await write.Db.Divisions.FindAsync([write.WorkspaceId, tool, input.LessonId], token), write.ExpectedRevision);
        division.BySize = input.Mode == "size";
        division.Count = input.Count;
        division.Size = input.Size;
        write.Change(division);
    }

    internal static async Task RenameTeamAsync(TeachingWrite write, RenameTeam input, CancellationToken token)
    {
        Require(input.Tool is LessonTool.Gramy or LessonTool.Sklady);
        await write.LessonAsync(input.Tool, input.LessonId, token);
        var row = Live(await write.Db.Teams
            .FindAsync([write.WorkspaceId, input.Tool, input.LessonId, input.TeamId], token), write.ExpectedRevision);
        row.NameCipher = write.ReplaceText(row, "name", row.NameCipher, input.Name);
    }

    internal static async Task PinAsync(TeachingWrite write, PinMember input, CancellationToken token)
    {
        const LessonTool tool = LessonTool.Sklady;
        Require(input.PinId != Guid.Empty);
        await write.LessonAsync(tool, input.LessonId, token);
        Live(await write.Db.Teams.FindAsync([write.WorkspaceId, tool, input.LessonId, input.TeamId], token));
        var member = Live(await write.Db.TeamMembers
            .FindAsync([write.WorkspaceId, tool, input.LessonId, input.TeamId, input.MemberId], token), write.ExpectedRevision);
        var source = write.Keys.For(member).Read("source-id", member.SourceIdCipher!);
        var pins = write.Db.TeamPins.Where(p => p.WorkspaceId == write.WorkspaceId && p.Tool == tool && p.LessonId == input.LessonId);
        Match(!await pins.AnyAsync(p => p.RowId == input.PinId, token));
        var position = 0;
        await foreach (var pin in pins.Where(p => p.Audit.DeletedUtc == null).AsAsyncEnumerable().WithCancellation(token))
        {
            Match(write.Keys.For(pin).Read("source-id", pin.SourceIdCipher!) != source);
            position = Math.Max(position, checked(pin.Position!.Value + 1));
        }
        var added = new TeamPin
        {
            WorkspaceId = write.WorkspaceId,
            Tool = tool,
            LessonId = input.LessonId,
            RowId = input.PinId,
            Position = position,
            Revision = write.Stamp.Revision,
            Audit = write.Stamp.Created,
        };
        added.SourceIdCipher = write.Keys.For(added).Protect("source-id", source);
        write.Db.TeamPins.Add(added);
    }

    internal static async Task UnpinAsync(TeachingWrite write, UnpinMember input, CancellationToken token)
    {
        await write.LessonAsync(LessonTool.Sklady, input.LessonId, token);
        var pin = Live(await write.Db.TeamPins
            .FindAsync([write.WorkspaceId, LessonTool.Sklady, input.LessonId, input.PinId], token), write.ExpectedRevision);
        _ = write.Keys.For(pin).Read("source-id", pin.SourceIdCipher!);
        pin.SourceIdCipher = null;
        pin.Position = null;
        write.Remove(pin);
    }
}
