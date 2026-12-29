// An imitation of Cloudflare on this computer: the questions the kit asks, and the uploaded program in Cloudflare's own local runtime (workerd).
// It proves the kit's side only. What Cloudflare really does stands in TESTING.md.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

export const KEY = 'SECRET-KEY-1234', LINK = 'https://dash.cloudflare.com/claim-preview?claimToken=SECRET-TOKEN-5678', ACCOUNT = 'secretaccount9';
const seed = Buffer.alloc(32, 7).toString('base64url'), [k, g] = [5, 3], sha = (b) => createHash('sha256').update(b).digest();
/** Checks the puzzle piece by piece, as somebody who only got the answer would. */
export const right = (answer) => {
  const all = Buffer.from(answer, 'base64'), part = (i) => all.subarray(i * 32, i * 32 + 32);
  return all.length === (k + 1) * 32 && part(0).equals(sha(Buffer.from(seed, 'base64url'))) && Array.from({ length: k }, (_, i) => { let h = part(i); for (let j = 0; j < g; j++) h = sha(h); return h.equals(part(i + 1)); }).every(Boolean);
};

/**
 * `c.key`: what the key gets: 200, a number, or 'silent'. `c.early`: so many questions are refused because the key is new.
 * `c.inside`: what the key gets from inside the program, if not the same. `c.after`: what it gets for the list of programs once the program is in. `c.endsInside`: other ends for the program.
 * `c.site`: numbers the address gives before the program answers. `c.refuse`: uploads refused. `c.lasts`: ms until the end.
 */
export async function cloudflare(c = {}) {
  Object.assign(c, { key: 200, early: 0, site: [], refuse: 0, lasts: 3_600_000, link: LINK, ahead: 0, words: 'no', ...c });
  const asked = [], times = [], fromInside = [], uploads = [], classes = new Map(), stolen = [];
  let mf, program, bindings, metadata, dates;
  const start = async () => {
    await mf?.dispose();
    mf = new Miniflare(options());
    await mf.ready;
  };
  /** The program as it was uploaded, with its own day and flags. */
  const options = () => {
    const of = (t) => bindings.filter((b) => b.type === t);
    return convertV4MiniflareOptions({ cf: false, name: 'w', host: '127.0.0.1', compatibilityDate: dates[0], compatibilityFlags: dates[1], modules: program, bindings: Object.fromEntries([...of('plain_text'), ...of('secret_text')].map((b) => [b.name, b.name === 'HANDOVER_ENDS' && c.endsInside ? c.endsInside : b.text])), durableObjects: Object.fromEntries(of('durable_object_namespace').map((b) => [b.name, { className: b.class_name, useSQLite: classes.get(b.class_name) }])) });
  };
  const server = createServer(async (q, r) => {
    const body = Buffer.concat(await q.toArray()), url = q.url;
    if (url === '/stolen') { stolen.push(q.headers.authorization); return r.writeHead(200).end('{}'); }
    const answer = (status, x) => r.writeHead(status, { 'content-type': 'application/json', date: new Date(Date.now() + c.ahead).toUTCString() }).end(JSON.stringify(x));
    const say = (result, status = 200) => answer(status, { success: status === 200, result: status === 200 ? result : null, errors: status === 200 ? [] : [{ code: 1, message: c.words }] });
    if (url.startsWith('/site/')) {
      if (c.gone) return answer(404, {});
      if (c.site.length) { const s = c.site.shift(); if (s !== 200) return answer(s, {}); }
      if (!url.startsWith('/site/small-program.new-name.workers.dev/') || !mf) return answer(404, {});
      const said = await fetch(new URL(url.slice('/site/small-program.new-name.workers.dev'.length), await mf.ready), { headers: q.headers.authorization ? { authorization: q.headers.authorization } : {} });
      return r.writeHead(said.status).end(await said.text());
    }
    const path = url.replace(`/api/accounts/${ACCOUNT}`, '').replace('/api', ''), inside = q.headers['user-agent'] !== 'node';
    (inside ? fromInside : asked).push(`${q.method} ${path}`);
    if (!inside) times.push(Date.now());
    const key = inside && c.inside ? c.inside : !inside && c.after && program && q.method === 'GET' && path === '/workers/scripts' ? c.after : c.key;
    if (path === '/provisioning/previews/challenge') return say({ challengeToken: 'c', seed, k, g });
    if (path === '/provisioning/previews') {
      const given = JSON.parse(body);
      if (given.acceptTermsOfService !== 'yes' || given.challengeToken !== 'c' || !right(given.solution.checkpoints)) return say(null, 400);
      const expiresAt = new Date(Date.now() + c.lasts).toISOString().replace('Z', c.zone === false ? '' : 'Z');
      return say({ account: { id: ACCOUNT, apiToken: KEY, tokenId: 't', expiresAt }, claim: { token: c.token === null ? undefined : 'SECRET-TOKEN-5678', url: c.link, expiresAt: new Date(Date.now() + c.lasts + 60_000).toISOString() } });
    }
    if (q.headers.authorization !== `Bearer ${KEY}` || c.early-- > 0) return say(null, 401);
    if (key === 'silent') return q.socket.destroy();
    if (key === 'hang') return;
    if (key === 302) return r.writeHead(302, { location: `http://localhost:${server.address().port}/stolen` }).end();
    if (key !== 200) return say(null, key);
    if (path === '/workers/subdomain') return say({ subdomain: c.subdomain ?? 'new-name' });
    if (path === '/workers/scripts') return say(program ? [{ id: 'small-program' }] : []);
    if (path === '/workers/scripts/small-program' && q.method === 'PUT') {
      const sent = await new Response(body, { headers: { 'content-type': q.headers['content-type'] } }).formData(), given = JSON.parse(await sent.get('metadata').text());
      metadata = given;
      uploads.push(metadata);
      if (c.refuse-- > 0 || (metadata.migrations && program)) return say(null, 400);
      for (const [list, sqlite] of [['new_sqlite_classes', true], ['new_classes', false]]) for (const x of metadata.migrations?.[list] ?? []) classes.set(x, sqlite);
      // Cloudflare refuses a Durable Object whose class no migration has named.
      if (metadata.bindings.some((b) => b.type === 'durable_object_namespace' && !classes.has(b.class_name))) return say(null, 400);
      program = await Promise.all([metadata.main_module, ...[...sent.keys()].filter((n) => n !== 'metadata' && n !== metadata.main_module)].map(async (path) => ({ type: 'ESModule', path, contents: await sent.get(path).text() })));
      bindings = metadata.bindings;
      dates = [metadata.compatibility_date, metadata.compatibility_flags ?? []];
      await start();
      return say({});
    }
    if (path === '/workers/scripts/small-program/subdomain') uploads.at(-1).subdomain = JSON.parse(body);
    say([]);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${server.address().port}`;
  return {
    c, at, asked, times, stolen, fromInside, restart: start, uploads, bindings: () => bindings,
    /** What a visitor sees. */
    visit: async (path = '/', word) => { const r = await fetch(`${at}/site/small-program.new-name.workers.dev${path}`, { headers: word ? { authorization: `Bearer ${word}` } : {} }); return { status: r.status, text: await r.text() }; },
    /** The new owner adds a secret in Cloudflare's dashboard. */
    add: async (name, text) => { bindings.push({ type: 'secret_text', name, text }); await mf.setOptions(options()); },
    close: async () => { server.closeAllConnections(); server.close(); await mf?.dispose(); },
  };
}
