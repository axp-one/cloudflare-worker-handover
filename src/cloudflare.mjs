// Cloudflare's questions, as its page on claim deployments describes them: https://developers.cloudflare.com/workers/platform/claim-deployments/
import { createHash } from 'node:crypto';
import { NEAR_THE_END } from './program/handover-rule.js';

/** For the tests: an imitation on this computer. Any other address is refused, because the key would go there. */
const TEST = process.env.HANDOVER_TEST;
if (TEST && !/^http:\/\/127\.0\.0\.1:\d+$/.test(TEST)) throw new Error('HANDOVER_TEST may only name this computer');
export const API = TEST ? `${TEST}/api` : 'https://api.cloudflare.com/client/v4';
/** The time between two looks. Only the tests may change it. */
export const PACE = TEST ? Number(process.env.HANDOVER_PACE ?? 1) : 1;
/** How far Cloudflare's clock is ahead of ours, from its last answer. */
export const clock = { ahead: 0 };
const PATIENCE = TEST ? 5_000 : 60_000;
export const wait = (ms) => new Promise((ok) => setTimeout(ok, ms * PACE));

/** One question. Never throws for what Cloudflare says or doesn't say: status 0 is no answer. `now` is Cloudflare's clock if it names one. */
export async function ask(method, path, body, key) {
  const json = body && !(body instanceof FormData);
  try {
    const r = await fetch(API + path, { method, redirect: 'manual', headers: { ...(json ? { 'content-type': 'application/json' } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: json ? JSON.stringify(body) : body, signal: AbortSignal.timeout(PATIENCE) });
    const date = Date.parse(r.headers.get('date') ?? '');
    if (date) clock.ahead = date - Date.now();
    const said = await r.json().catch(() => undefined);
    return { status: r.status, ok: r.ok && said?.success === true, result: said?.result, why: (said?.errors ?? []).map((e) => `${e.code} ${e.message}`).join('; '), now: Math.max(Date.now(), date || 0) };
  } catch (e) { return { status: 0, ok: false, why: e.name === 'TimeoutError' ? 'no answer in time' : (e.cause?.code ?? e.name), now: Date.now() }; }
}
/** The result, or an error. A key that was just made is refused with 401 for some seconds, so with a key we ask again for up to a minute. */
export async function must(method, path, body, key) {
  let said = await ask(method, path, body, key);
  for (let i = 0; key && said.status === 401 && i < 20; i++) { await wait(3_000); said = await ask(method, path, body, key); }
  if (!said.ok) throw new Error(`Cloudflare didn't do it (${method} ${path.replace(/^\/accounts\/[^/]+/, '')}): ${said.status || 'no answer'} ${said.why}`);
  return said.result;
}

/** Cloudflare's proof of work: a long chain of hashes, with every g-th one shown. */
export function solve({ seed, k, g }) {
  const bytes = Buffer.from(String(seed), 'base64url'), sha = (b) => createHash('sha256').update(b).digest();
  if (bytes.length !== 32 || !Number.isInteger(k) || !Number.isInteger(g) || k < 1 || g < 1 || k * g > 64_000_000) throw new Error('Cloudflare gave a puzzle this kit doesn’t know');
  let hash = sha(bytes);
  const shown = [hash];
  for (let i = 0; i < k; i++) { for (let j = 0; j < g; j++) hash = sha(hash); shown.push(hash); }
  return Buffer.concat(shown).toString('base64');
}

/** A new temporary account. Only after a person accepted Cloudflare's terms. */
export async function newAccount() {
  const c = await must('POST', '/provisioning/previews/challenge', {});
  // Key and link are removed by this computer's clock. If it is wrong, that happens too early or too late.
  if (Math.abs(clock.ahead) > 60_000) throw new Error(`This computer's clock is ${Math.round(Math.abs(clock.ahead) / 60_000)} minutes ${clock.ahead > 0 ? 'behind' : 'ahead'}. Set it first`);
  const made = await must('POST', '/provisioning/previews', { termsOfService: 'https://www.cloudflare.com/terms/', privacyPolicy: 'https://www.cloudflare.com/privacypolicy/', acceptTermsOfService: 'yes', challengeToken: c.challengeToken, solution: { checkpoints: solve(c) } });
  const { account, claim } = made ?? {}, ends = [account?.expiresAt, claim?.expiresAt].map((t) => (/(Z|[+-]\d\d:?\d\d)$/i.test(t ?? '') ? Date.parse(t) : Number.NaN));
  // The customer will open this link: it has to lead to Cloudflare.
  if (!/^\w+$/.test(account?.id ?? '') || !account.apiToken || !ends.every((t) => t > Date.now() + 5 * 60_000) || !URL.canParse(claim?.url) || new URL(claim.url).origin !== 'https://dash.cloudflare.com') throw new Error('Cloudflare’s answer has another form than its page describes. An account may have been made; without a takeover Cloudflare deletes it after the hour');
  return { account: account.id, key: account.apiToken, link: claim.url, token: claim.token, ends };
}

/** Three questions that change nothing. In the tries at Cloudflare on 25 December 2026 all three got 401 after the takeover. */
const QUESTIONS = [['see the programs', 'workers/scripts'], ['see the storage', 'storage/kv/namespaces'], ['see the addresses', 'workers/subdomain']];
export async function tryKey({ account, key }, rounds = 5) {
  const heard = [];
  for (let i = 0; i < rounds; i++) {
    if (i) await wait(15_000); // over a whole minute: a short fault at Cloudflare must not look like a takeover
    heard.push(...await Promise.all(QUESTIONS.map(async ([what, path]) => ({ what, ...await ask('GET', `/accounts/${account}/${path}`, undefined, key) }))));
  }
  return heard;
}
/** What the answers prove. `works` in the last round, `dead`, `over` (refused, but its time was up, which proves nothing) or `unclear`. */
export function judge(heard, ends) {
  if (heard.slice(-QUESTIONS.length).some((h) => h.status === 200)) return 'works';
  if (!heard.length || !heard.every((h) => h.status === 401)) return 'unclear';
  return heard.every((h) => h.now < Math.min(...ends) - NEAR_THE_END) ? 'dead' : 'over';
}
