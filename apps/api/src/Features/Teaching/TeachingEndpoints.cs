using Klasownia.Api.Sync;
using Klasownia.Api.Teaching.Cabinets;
using Klasownia.Api.Teaching.Games;
using Klasownia.Api.Teaching.Lessons;
using Klasownia.Api.Teaching.Teams;
using Klasownia.Api.Teaching.Timer;
using Klasownia.Api.Teaching.Transfer;

namespace Klasownia.Api.Teaching;

internal static class TeachingEndpoints
{
    private sealed record TeachingCommand<T>(long ExpectedRevision, T Change) : SyncCommand;

    internal static void MapTeachingEndpoints(this RouteGroupBuilder sync)
    {
        var commands = sync.MapGroup("/teaching").RequireRateLimiting("sync-save");
        Register<LibraryWrites.CreateLesson<Save.Draw>>("losik/create",
            (write, input, token) => LibraryWrites.CreateLessonAsync(write, LessonTool.Losik, input, token));
        Register<LibraryWrites.CreateLesson<Save.Groups>>("sklady/create",
            (write, input, token) => LibraryWrites.CreateLessonAsync(write, LessonTool.Sklady, input, token));
        Register<LibraryWrites.CreateLesson<Save.Game>>("gramy/create",
            (write, input, token) => LibraryWrites.CreateLessonAsync(write, LessonTool.Gramy, input, token));
        Register<LibraryWrites.CopyDivision>("sklady/copy", LibraryWrites.CopyDivisionAsync);
        Register<LibraryWrites.DeleteLesson>("lessons/delete", LibraryWrites.DeleteLessonAsync);
        Register<LessonWrites.SwapLessons>("lessons/swap", LessonWrites.SwapLessonsAsync);
        Register<LessonWrites.ArchiveLesson>("lessons/archive", LessonWrites.ArchiveAsync);
        Register<LessonWrites.RenameLesson>("lessons/rename", LessonWrites.RenameLessonAsync);
        Register<RosterWrites.RenameParticipant>("lessons/rename-participant", RosterWrites.RenameParticipantAsync);
        Register<RosterWrites.SetAttendance>("lessons/attendance", RosterWrites.AttendanceAsync);
        Register<RosterWrites.RefreshRoster>("lessons/refresh", RosterWrites.RefreshRosterAsync);
        Register<LessonWrites.SelectLesson>("lessons/select", LessonWrites.SelectAsync);
        Register<LessonWrites.AdvanceDraw>("losik/draw", LessonWrites.DrawAsync);
        Register<TeamWrites.RenameTeam>("teams/rename", TeamWrites.RenameTeamAsync);
        Register<TeamWrites.DivisionSettings>("sklady/settings", TeamWrites.ConfigureAsync);
        Register<TeamWrites.PinMember>("sklady/pin", TeamWrites.PinAsync);
        Register<TeamWrites.UnpinMember>("sklady/unpin", TeamWrites.UnpinAsync);

        Register<GameWrites.QuickMatch>("gramy/quick-match", GameWrites.QuickMatchAsync);
        Register<GameWrites.AdjustScore>("gramy/score", GameWrites.AdjustScoreAsync);
        Register<GameWrites.StartMatch>("gramy/start", GameWrites.StartMatchAsync);
        Register<GameWrites.FinishMatch>("gramy/finish", GameWrites.FinishMatchAsync);
        Register<TimerWrites.TimerCommand>("cyk/command", TimerWrites.TimerAsync);
        Register<TimerWrites.TimerSettings>("cyk/settings", TimerWrites.ConfigureTimerAsync);

        Register<CabinetWrites.CreateSet>("ocenomat/create", CabinetWrites.CreateSetAsync);
        Register<CabinetWrites.DeleteSet>("ocenomat/delete", CabinetWrites.DeleteSetAsync);
        Register<CabinetWrites.RenameTask>("ocenomat/rename-task", CabinetWrites.RenameTaskAsync);
        Register<CabinetWrites.ChooseSet>("ocenomat/select", CabinetWrites.ChooseSetAsync);
        Register<CabinetWrites.OpenBox>("ocenomat/open", CabinetWrites.OpenBoxAsync);
        Register<CabinetWrites.NextTurn>("ocenomat/turn", CabinetWrites.TurnAsync);
        Register<CabinetWrites.Shuffle>("ocenomat/shuffle", CabinetWrites.ShuffleAsync);

        void Register<T>(string operation, Func<TeachingWrite, T, CancellationToken, Task> apply) where T : class =>
            commands.MapPost(operation, CommandExecutor.Handler<TeachingCommand<T>>(operation, ParseTeaching<T>,
                async (input, db, workspace, clock, token) =>
                {
                    using var keys = db.ProtectRows(workspace);
                    var stamp = WriteStamp.Advance(workspace, clock);
                    var write = new TeachingWrite(db, workspace.Id, keys, stamp, input.ExpectedRevision, input.BaseCursor);
                    await apply(write, input.Change, token);
                    return stamp;
                }));
    }

    private static TeachingCommand<T>? ParseTeaching<T>(ReadOnlyMemory<byte> bytes) where T : class
    {
        var input = Save.Decode<TeachingCommand<T>>(bytes);
        return input.Change is not null && input.WorkspaceId != Guid.Empty && input.MutationId != Guid.Empty &&
            input.DeviceId != Guid.Empty && input.ExpectedRevision is >= 0 and <= SyncCommand.MaxCounter &&
            input.Generation is >= 0 and <= SyncCommand.MaxCounter && input.BaseCursor is >= 0 and <= SyncCommand.MaxCounter
            ? input : null;
    }
}
