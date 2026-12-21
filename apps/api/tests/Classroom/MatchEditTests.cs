using System.Text.Json.Nodes;
using Klasownia.Api.Classroom;
using Xunit;

namespace Klasownia.Api.Tests.Classroom;

public sealed class MatchEditTests
{
    private static JsonNode Game(int first, int second, string stage = "live") =>
        new JsonObject
        {
            ["data"] = new JsonObject
            {
                ["stage"] = stage,
                ["matches"] = new JsonArray(new JsonObject { ["score"] = first }, new JsonObject { ["score"] = second }),
            },
        };

    [Fact]
    public void ScoringOnTwoCourtsPreservesBothScores()
    {
        var merged = MatchEdits.Merge(Game(0, 0), Game(1, 0), Game(0, 2));
        var matches = merged.GetProperty("data").GetProperty("matches");
        Assert.Equal(1, matches[0].GetProperty("score").GetInt32());
        Assert.Equal(2, matches[1].GetProperty("score").GetInt32());
    }

    [Fact]
    public void AnotherEditOfTheSameMatchRequiresReview()
    {
        Assert.Throws<StaleEditException>(() => MatchEdits.Merge(Game(0, 0), Game(1, 0), Game(2, 0)));
    }

    [Fact]
    public void ReassigningAnotherCourtInvalidatesTheSchedule()
    {
        var updated = Game(0, 0);
        updated["data"]!["matches"]![1]!["court"] = 3;
        Assert.Throws<StaleEditException>(() => MatchEdits.Merge(Game(0, 0), Game(1, 0), updated));
    }

    [Fact]
    public void AFinishedGameCannotAcceptLateScores()
    {
        Assert.Throws<StaleEditException>(() => MatchEdits.Merge(Game(0, 0), Game(1, 0), Game(0, 1, "finished")));
    }
}
