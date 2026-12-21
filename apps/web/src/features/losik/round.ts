import { eligibleOrderedParticipants, type GroupSnapshot } from "../participants/index.ts";
import type { DrawRecord } from "../../storage/index.ts";

export function round(group: GroupSnapshot) {
  const draw = group.draw.value;
  const saved = draw.status === "realized" ? draw : null;
  const present = eligibleOrderedParticipants(group).map((person) => person.participantId);
  const drawn = new Set((saved?.drawnIds ?? []).filter((id) => group.profiles.has(id)));
  const remaining = present.filter((id) => !drawn.has(id));
  const available = new Set(remaining);
  const queue = (saved?.queue ?? []).filter((id) => available.has(id));
  const winner = saved?.winnerId ?? null;

  function result(winnerId: string | null, next: readonly string[], replace = false): DrawRecord {
    const drawnIds = [...drawn].filter((id) => !replace || id !== winner);
    if (winnerId && !drawn.has(winnerId)) drawnIds.push(winnerId);
    return { status: "realized", winnerId, queue: next, drawnIds, noRepeat: drawnIds.length };
  }

  function candidates(repeat: boolean, replace = false) {
    const pool = repeat ? present : remaining;
    return replace ? pool.filter((id) => id !== winner) : pool;
  }

  function pick(repeat: boolean, replace = false): DrawRecord {
    const pool = candidates(repeat, replace);
    const id = pool[Math.floor(Math.random() * pool.length)];
    if (!id) throw new Error("Empty draw pool");
    return result(
      id,
      queue.filter((entry) => entry !== id),
      replace,
    );
  }

  function shuffle(): DrawRecord {
    const next = [...remaining];
    for (let i = next.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [next[i], next[j]] = [next[j]!, next[i]!];
    }
    return result(null, next);
  }

  return {
    winner,
    queue,
    remaining,
    present,
    candidates,
    pick,
    shuffle,
    serve: () => result(queue[0]!, queue.slice(1)),
    defer: () => result(null, [...queue.slice(1), queue[0]!]),
    skip: () => result(null, queue.slice(1)),
  };
}
