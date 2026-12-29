// Runs inside the program that is handed over. It holds the maker's key and asks Cloudflare whether that key is dead.
// "taken" says one thing: the maker's key was refused. It doesn't say who is visiting. Never let anybody in because of it alone.
import { DurableObject } from 'cloudflare:workers';
import { APART, next, NOBODY } from './handover-rule.js';

/** A visitor waits this long for Cloudflare's answer at the most, and then gets what was known before. */
const PATIENCE = 1_000;

export class Handover extends DurableObject {
  #asking;
  /** `new`, `waiting` or `taken`. Asks at most every five seconds, one question at a time, and only when somebody visits. */
  async state() {
    const kv = this.ctx.storage.kv, ends = this.#ends(), known = kv.get('state') ?? NOBODY, now = Date.now();
    // After a takeover we go on looking until the end, every half minute, in case it was a fault at Cloudflare.
    const over = known.state === 'taken' && now > Math.max(...ends);
    if (!over && !this.#asking && now - (kv.get('asked') ?? 0) >= (known.state === 'taken' ? 6 * APART : APART)) {
      kv.put('asked', now);
      this.#asking = this.#ask().then((status) => { kv.put('asked', Date.now()); kv.put('state', next(kv.get('state') ?? NOBODY, status, Date.now(), ends)); }).catch(() => {}).finally(() => { this.#asking = undefined; });
      this.ctx.waitUntil(this.#asking);
    }
    if (this.#asking) await Promise.race([this.#asking, new Promise((ok) => setTimeout(ok, PATIENCE))]);
    return (kv.get('state') ?? NOBODY).state;
  }
  #ends() { return String(this.env.HANDOVER_ENDS).split(',').map(Number); }
  /** One question that changes nothing. Only the number of the answer counts. */
  async #ask() {
    try {
      const r = await fetch(`${this.env.HANDOVER_API}/accounts/${this.env.HANDOVER_ACCOUNT}/workers/scripts`, { redirect: 'manual', headers: { authorization: `Bearer ${this.env.HANDOVER_KEY}` }, signal: AbortSignal.timeout(8_000) });
      await r.body?.cancel();
      return r.status;
    } catch { return 0; }
  }
}
