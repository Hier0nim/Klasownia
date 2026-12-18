/** Read a Retry-After delay or HTTP date as a Unix deadline in milliseconds. */
export function retryDeadline(value: string | null, now = Date.now()) {
  if (!value) return;
  const deadline = /^\d+$/.test(value)
    ? now + Number(value) * 1000
    : value.endsWith(" GMT")
      ? Date.parse(value)
      : NaN;
  return Number.isSafeInteger(deadline) && deadline > now ? deadline : undefined;
}

/** A partially elapsed second still counts until the server deadline. */
export function secondsLeft(deadline: number, now: number) {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

/** Format a nonnegative countdown without changing the width of the seconds field. */
export function clockText(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
