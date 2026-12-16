using Klasownia.Api.Teaching.Transfer;

namespace Klasownia.Api.Teaching.Timer;

internal static class TimerRows
{
    internal static void WriteTimer(LessonTimer row, Save.Timer timer, RowProtector keys)
    {
        row.Interval = timer.Mode == "interval";
        row.RestPhase = timer.Phase == "rest";
        row.Work = timer.Work;
        row.WorkSeconds = timer.WorkSeconds;
        row.Rest = timer.Rest;
        row.RestSeconds = timer.RestSeconds;
        row.Rounds = timer.Rounds;
        row.Round = timer.Round;
        row.Finished = timer.Finished;
        row.Sound = timer.Sound;
        row.Seconds = timer.Clock.Seconds;
        row.Left = timer.Clock.Left;
        row.Ends = timer.Clock.Ends;
        var cells = keys.For(row);
        row.ExtensionsCipher = cells.Extras(timer);
        row.ClockExtensionsCipher = cells.Extras(timer.Clock, "clock-extensions");
    }
}
