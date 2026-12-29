// Has somebody taken the account over? The rule on its own, without Cloudflare, so that it can be tried with any clock.

/** Between two questions, however many people visit. */
export const APART = 5_000;
/** So near its end a key may die by itself. */
export const NEAR_THE_END = 2 * 60_000;
/** Cloudflare says that it deletes an account nobody took, but not when. We take it that this long after the end it has. */
export const AFTER_THE_END = 30 * 60_000;
export const NOBODY = { state: 'new', refused: 0, late: 0 };

/**
 * `before`: what we knew. `status`: what Cloudflare said to the key now, 0 for nothing. `ends`: when key and link end.
 * `new`: the key has never worked yet. `waiting`: it worked. `taken`: it is dead.
 */
export function next(before, status, now, ends) {
  // An end that is no time: then we could not tell a takeover from the end.
  if (!ends.length || !ends.every((x) => Number.isSafeInteger(x) && x > 0)) return before;
  // A key that works was never dead. This also takes back a "taken" that came from a fault at Cloudflare.
  if (status === 200) return { state: 'waiting', refused: 0, late: 0 };
  if (before.state === 'taken') return before;
  // Never the time alone: the key has to be refused as well, three times.
  if (now > Math.max(...ends) + AFTER_THE_END) {
    const late = (before.late ?? 0) + (status === 401 || status === 403 ? 1 : 0);
    return { ...before, state: late < 3 ? before.state : 'taken', late };
  }
  // Before its first success a key may only be too new. A 403 comes for some seconds with new addresses, and 5xx or silence say nothing about the key.
  if (before.state !== 'waiting' || now > Math.min(...ends) - NEAR_THE_END) return before;
  // In a row: any other answer begins the count again.
  if (status !== 401) return { ...before, refused: 0 };
  const refused = before.refused + 1;
  return { ...before, state: refused < 3 ? 'waiting' : 'taken', refused };
}
