using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Classroom.SyncContract;

namespace Klasownia.Api.Classroom;

/// <summary>Two devices can score different fixtures on an unchanged live schedule.</summary>
internal static class MatchEdits
{
    internal static async Task<Dictionary<string, HashSet<int>>> ReconcileAsync(Batch batch,
        IReadOnlyDictionary<Target, RecordRevision> revisions, KlasowniaDbContext db, Games games,
        RowProtector protector, CancellationToken cancellationToken)
    {
        var reconciled = new Dictionary<string, HashSet<int>>();
        if (batch.GameBases is null)
        {
            return reconciled;
        }
        var bases = new Dictionary<Target, JsonElement>();
        foreach (var item in batch.GameBases)
        {
            if (item is null || item.Value.ValueKind != JsonValueKind.Object ||
                !bases.TryAdd(new RecordAddress.Game(item.GameId).Key(), item.Value))
            {
                throw new InvalidEditException();
            }
        }
        var targets = bases.Keys.Where(key => revisions.TryGetValue(key, out var r) && !r.Deleted).ToHashSet();
        var current = await games.ReadAsync(batch.WorkspaceId, targets, cancellationToken);
        for (var index = 0; index < batch.Changes.Length; index++)
        {
            if (batch.Changes[index] is not Put { Target: RecordAddress.Game address } put ||
                !bases.Remove(address.Key(), out var original))
            {
                continue;
            }
            var key = address.Key();
            if (!current.TryGetValue(key, out var game) || put.Expected == "absent")
            {
                throw new StaleEditException();
            }
            var revision = revisions[key];
            var version = revision.Version.ToString("D");
            var stored = JsonSerializer.SerializeToNode(game, JsonSerializerOptions.Web)!;
            var before = JsonNode.Parse(original.GetRawText())!;
            if (version == put.Expected && JsonNode.DeepEquals(before, stored))
            {
                continue;
            }
            var predecessor = Guid.Parse(RecordAddress.Uuid(put.Expected));
            var receipts = db.Set<BatchReceipt>().Where(r => r.WorkspaceId == batch.WorkspaceId &&
                r.Generation == batch.Generation);
            var receipt = await receipts.Where(r => r.BatchId == predecessor || r.MergedVersion == predecessor)
                .SingleOrDefaultAsync(cancellationToken);
            if (receipt is null || receipt.Cursor > revision.Cursor)
            {
                throw new StaleEditException();
            }
            // A correction can restore the original score while invalidating an offline edit.
            var later = receipts.Where(r => r.Cursor > receipt.Cursor).Select(r => r.BatchId);
            var positions = await db.Set<GameMatchRow>().Where(m => m.WorkspaceId == batch.WorkspaceId &&
                m.GameId == key.Id && later.Contains(m.Revision)).Select(m => m.Position).ToListAsync(cancellationToken);
            var changed = positions.ToHashSet();
            // Only a pull exposes MergedVersion. A queued successor still has the local view.
            if (receipt.BatchId == predecessor && receipt.MergedVersion is not null &&
                receipt.ReadProof(protector).UnseenMatches.TryGetValue(key.Id, out var unseen))
            {
                changed.UnionWith(unseen);
            }
            var merged = Merge(before, JsonNode.Parse(put.Value.GetRawText()), stored, changed);
            // Both starts can be legal separately but occupy the same court together.
            try
            {
                _ = GameWireParser.Parse(merged, key.Id, "game");
            }
            catch (InvalidEditException)
            {
                _ = GameWireParser.Parse(put.Value, key.Id, "game");
                throw new StaleEditException();
            }
            batch.Changes[index] = new Put(address, version, merged);
            reconciled.Add(key.Id, changed);
        }
        if (bases.Count != 0)
        {
            throw new InvalidEditException();
        }
        return reconciled;
    }

    private static bool Flag(JsonObject match, string name) =>
        match[name] is JsonValue value && value.TryGetValue<bool>(out var flag) && flag;

    private static bool SameFixture(JsonObject basis, JsonObject next) =>
        JsonNode.DeepEquals(basis["a"], next["a"]) &&
        JsonNode.DeepEquals(basis["b"], next["b"]) &&
        JsonNode.DeepEquals(basis["slot"], next["slot"]) &&
        (JsonNode.DeepEquals(basis["court"], next["court"]) ||
            (!Flag(basis, "started") && !Flag(basis, "done") && (Flag(next, "started") || Flag(next, "done"))));

    internal static JsonElement Merge(JsonNode before, JsonNode? after, JsonNode current,
        IReadOnlySet<int>? changedSinceBase = null)
    {
        static JsonArray Detach(JsonNode? game)
        {
            if (game is not JsonObject row || row["data"] is not JsonObject data ||
                data["stage"]?.ToString() != "live" || data["matches"] is not JsonArray matches)
            {
                throw new StaleEditException();
            }
            data.Remove("matches");
            return matches;
        }

        var original = Detach(before);
        var edited = Detach(after);
        var remote = Detach(current);
        if (!JsonNode.DeepEquals(before, after) || !JsonNode.DeepEquals(before, current) ||
            original.Count != edited.Count || original.Count != remote.Count)
        {
            throw new StaleEditException();
        }
        var changed = false;
        for (var i = 0; i < original.Count; i++)
        {
            if (original[i] is not JsonObject basis || edited[i] is not JsonObject local ||
                remote[i] is not JsonObject other || !SameFixture(basis, local) || !SameFixture(basis, other))
            {
                throw new StaleEditException();
            }
            if (JsonNode.DeepEquals(original[i], edited[i]))
            {
                continue;
            }
            if (changedSinceBase?.Contains(i) == true || !JsonNode.DeepEquals(original[i], remote[i]))
            {
                throw new StaleEditException();
            }
            changed = true;
            remote[i] = edited[i]?.DeepClone();
        }
        if (!changed)
        {
            throw new StaleEditException();
        }
        current["data"]!["matches"] = remote;
        if (remote.All(item => item is JsonObject match && Flag(match, "done")))
        {
            current["data"]!["stage"] = "finished";
        }
        return JsonSerializer.SerializeToElement(current);
    }
}
