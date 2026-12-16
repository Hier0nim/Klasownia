using Klasownia.Api.Sync;
using Klasownia.Api.Teaching.Transfer;
using static Klasownia.Api.Teaching.TeachingWrite;
using static Klasownia.Api.Teaching.Transfer.Save;

namespace Klasownia.Api.Teaching.Timer;

internal static class TimerWrites
{
    internal sealed record TimerCommand(string Action);
    internal sealed record TimerSettings(string Mode, int Work, int WorkSeconds, int Rest, int RestSeconds, int Rounds, bool Sound);

    internal static async Task ConfigureTimerAsync(TeachingWrite write, TimerSettings input, CancellationToken token)
    {
        var row = Live(await write.Db.LessonTimers.FindAsync([write.WorkspaceId], token), write.ExpectedRevision);
        var old = TeachingSnapshot.Read(row, write.Keys);
        var seconds = input.Work * 60 + input.WorkSeconds;
        Require(seconds > 0 && (input.Mode == "single" || input.Rest * 60 + input.RestSeconds > 0));
        var timer = new Save.Timer(input.Mode, input.Work, input.WorkSeconds, input.Rest, input.RestSeconds, input.Rounds,
            1, "work", new Clock(seconds, seconds, 0) { Extra = old.Clock.Extra }, input.Sound, false)
        { Extra = old.Extra };
        Check(timer);
        TimerRows.WriteTimer(row, timer, write.Keys);
        write.Change(row);
    }

    internal static async Task TimerAsync(TeachingWrite write, TimerCommand input, CancellationToken token)
    {
        var row = Live(await write.Db.LessonTimers.FindAsync([write.WorkspaceId], token), write.ExpectedRevision);
        var timer = TeachingSnapshot.Read(row, write.Keys);
        var now = new DateTimeOffset(write.Stamp.Utc).ToUnixTimeMilliseconds();
        switch (input.Action)
        {
            case "start":
                Match(timer.Clock.Ends == 0 && timer.Clock.Left > 0 && timer.Finished != true &&
                    timer.Clock.Left <= (SyncCommand.MaxCounter - now) / 1000);
                timer = timer with { Clock = timer.Clock with { Ends = now + 1000 * timer.Clock.Left } };
                break;
            case "reset":
                var work = timer.Work * 60 + timer.WorkSeconds;
                timer = timer with { Clock = new Clock(work, work, 0) { Extra = timer.Clock.Extra }, Finished = false, Phase = "work", Round = 1 };
                break;
            case "pause":
            case "advance":
                Match(timer.Clock.Ends > 0 && (input.Action == "pause" || timer.Clock.Ends <= now));
                while (timer.Clock.Ends != 0 && timer.Clock.Ends <= now)
                {
                    if (timer.Mode == "single" || (timer.Round == timer.Rounds && timer.Phase == "work"))
                    {
                        timer = timer with { Finished = true, Clock = timer.Clock with { Left = 0, Ends = 0 } };
                        break;
                    }
                    var rest = timer.Phase == "work";
                    var seconds = rest ? timer.Rest * 60 + timer.RestSeconds : timer.Work * 60 + timer.WorkSeconds;
                    timer = timer with
                    {
                        Phase = rest ? "rest" : "work",
                        Round = timer.Round + (rest ? 0 : 1),
                        Clock = new Clock(seconds, seconds, timer.Clock.Ends + seconds * 1000) { Extra = timer.Clock.Extra },
                    };
                }
                if (input.Action == "pause" && timer.Clock.Ends > 0)
                {
                    timer = timer with { Clock = timer.Clock with { Ends = 0, Left = (timer.Clock.Ends - now + 999) / 1000 } };
                }
                break;
            default:
                throw new System.Text.Json.JsonException();
        }
        Check(timer);
        write.Change(row);
        row.Left = timer.Clock.Left;
        row.Seconds = timer.Clock.Seconds;
        row.Ends = timer.Clock.Ends;
        row.Finished = timer.Finished;
        row.Round = timer.Round;
        row.RestPhase = timer.Phase == "rest";
    }
}
