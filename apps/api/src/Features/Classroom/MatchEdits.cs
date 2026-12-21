using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using static Klasownia.Api.Classroom.SyncContract;

namespace Klasownia.Api.Classroom;

/// <summary>Two devices can score different fixtures on an unchanged live schedule.</summary>
internal static class MatchEdits
{
    internal static async Task<HashSet<Target>> ReconcileAsync(Batch batch, IReadOnlyDictionary<Target, RecordRevision> revisions,
        KlasowniaDbContext db, Games games, CancellationToken cancellationToken)
    {
        var reconciled = new HashSet<Target>();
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
            var cursor = await receipts.Where(r => r.BatchId == predecessor || r.MergedVersion == predecessor)
                .Select(r => r.Cursor).SingleOrDefaultAsync(cancellationToken);
            if (cursor == 0 || cursor > revision.Cursor)
            {
                throw new StaleEditException();
            }
            // A correction can restore the original score while invalidating an offline edit.
            var later = receipts.Where(r => r.Cursor > cursor).Select(r => r.BatchId);
            var changed = await db.Set<GameMatchRow>().Where(m => m.WorkspaceId == batch.WorkspaceId &&
                m.GameId == key.Id && later.Contains(m.Revision)).Select(m => m.Position).ToListAsync(cancellationToken);
            var merged = Merge(before, JsonNode.Parse(put.Value.GetRawText()), stored, changed.ToHashSet());
            batch.Changes[index] = new Put(address, version, merged);
            reconciled.Add(key);
        }
        if (bases.Count != 0)
        {
            throw new InvalidEditException();
        }
        return reconciled;
    }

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
                remote[i] is not JsonObject other)
            {
                throw new StaleEditException();
            }
            foreach (var field in new[] { "a", "b", "slot", "court" })
            {
                if (!JsonNode.DeepEquals(basis[field], local[field]) || !JsonNode.DeepEquals(basis[field], other[field]))
                {
                    throw new StaleEditException();
                }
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
        return JsonSerializer.SerializeToElement(current);
    }
}
