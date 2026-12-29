// The rules, each against an imitation of Cloudflare on this computer.
//   node test/try.mjs             all (about a minute)
//   node test/try.mjs watch       only these
import { execFile, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, solve } from '../src/cloudflare.mjs';
import { AFTER_THE_END, NEAR_THE_END, next, NOBODY } from '../src/program/handover-rule.js';
import { ACCOUNT, cloudflare, KEY, LINK, right } from './imitation.mjs';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url)), settings = fileURLToPath(new URL('../example/settings.json', import.meta.url));
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), SECRET = /SECRET|secretaccount/;

/** A maker with an own folder and an own Cloudflare. */
async function maker(c, env = {}) {
  const cf = await cloudflare(c), home = mkdtempSync(join(tmpdir(), 'handover-')), printed = [];
  const file = join(home, 'state', 'small-program.json'), opener = join(home, 'opener');
  writeFileSync(opener, `#!/bin/sh\nprintf %s "$1" > "${home}/opened"; cat "$1" > "${home}/page"; ls -l "$1" > "${home}/rights"\n`); chmodSync(opener, 0o755);
  const run = (...args) => new Promise((ok) => execFile(process.execPath, [cli, ...args], { env: { ...process.env, HANDOVER_TEST: cf.at, HANDOVER_PACE: '0.02', HANDOVER_HOME: join(home, 'state'), HANDOVER_OPEN: opener, ...env }, timeout: 45_000 }, (e, out, err) => { printed.push(out + err); ok({ code: e ? e.code : 0, out: out + err }); }));
  return { ...cf, home, file, run, printed: () => printed.join('\n'), kept: () => JSON.parse(readFileSync(file, 'utf8')), change: (x) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...x })), make: () => run('make', settings, '--terms-accepted'), end: async () => { await cf.close(); rmSync(home, { recursive: true }); } };
}
/** With a maker, and always cleaned up. Whatever a test does, no secret may be printed. */
const using = (c, go, env) => async () => {
  const m = await maker(typeof c === 'function' ? c() : c, env);
  try { const [ok, saw] = await go(m); return SECRET.test(m.printed()) ? [false, `a secret was printed: ${m.printed().slice(0, 300)}`] : [ok, saw]; } finally { await m.end(); }
};
/** No file of the kit holds a secret, whatever its name. */
const forgotten = (m) => readdirSync(join(m.home, 'state')).every((f) => !SECRET.test(readFileSync(join(m.home, 'state', f), 'utf8')));
/** Visits the program every second until it says `state`, for so many seconds at the most. Gives what it said last. */
const until = async (m, state, seconds) => { let last; for (let i = 0; i <= seconds; i++) { last = JSON.parse((await m.visit()).text).state; if (last === state) break; await wait(1_000); } return last; };

const hour = 3_600_000, minute = 60_000, ends = [hour, hour + minute], go = (from, ...asked) => asked.reduce((s, [status, now]) => next(s, status, now, ends), from).state;
const waiting = { state: 'waiting', refused: 0 }, taken = { state: 'taken', refused: 3 };

// [name, what must be true, how to find out → [as expected, what was seen]]
const TESTS = [
  // The rule inside the program, with a clock of our own
  ['rule-three', 'three refusals in a row are a takeover, two are not, and any other answer begins the count again', () => { const r = [go(waiting, [401, 1], [401, 2]), go(waiting, [401, 1], [401, 2], [401, 3]), go(waiting, [401, 1], [401, 2], [200, 3], [401, 4], [401, 5]), go(waiting, [401, 1], [401, 2], [500, 3], [401, 4], [403, 5], [401, 6])]; return [r.join() === 'waiting,taken,waiting,waiting', r.join()]; }],
  ['rule-new', 'a key that has never worked may only be too new', () => { const r = go(NOBODY, ...Array(9).fill([401, 1])); return [r === 'new', r]; }],
  ['rule-other', '403, 5xx, 429 and silence are no takeover', () => { const r = [0, 302, 400, 403, 404, 429, 500, 503].filter((s) => go(waiting, ...Array(9).fill([s, 1])) !== 'waiting'); return [!r.length, r.join()]; }],
  ['rule-end', 'near the end, and up to half an hour after it, a refusal says nothing', () => { const r = [hour - NEAR_THE_END + 1, hour, hour + minute, ends[1] + AFTER_THE_END].filter((t) => go(waiting, ...Array(9).fill([401, t])) !== 'waiting'); return [!r.length && go(waiting, ...Array(3).fill([401, hour - NEAR_THE_END])) === 'taken', r.join()]; }],
  ['rule-after', 'half an hour after the end a key refused three times is enough, but never the time alone', () => { const t = ends[1] + AFTER_THE_END + 1, r = [401, 403, 0, 500, 404].map((s) => go(waiting, [s, t], [s, t], [s, t])); return [r.join() === 'taken,taken,waiting,waiting,waiting' && go(NOBODY, [401, t], [0, t], [401, t], [401, t]) === 'taken' && go({ state: 'waiting', refused: 2 }, [401, t], [401, t]) === 'waiting' && go(waiting, [401, t], [401, t], [200, t], [401, t]) === 'waiting', r.join()]; }],
  ['rule-back', 'a key that works again was never dead', () => { const r = go(taken, [200, 1]); return [r === 'waiting' && go(taken, [500, 1]) === 'taken', r]; }],
  ['rule-no-end', 'with an end that is no time, nothing is ever called taken', () => { const r = [[], [NaN, 1], [0, 1], [-1, 5]].filter((e) => next({ state: 'waiting', refused: 2 }, 401, 1e15, e).state !== 'waiting'); return [!r.length, JSON.stringify(r)]; }],
  ['judge', 'only refusals with 401, all of them, before the end, prove that the key is dead', () => {
    const h = (...x) => x.map(([status, now]) => ({ status, now })), r = [h([401, 1], [401, 2]), h([401, 1], [200, 2]), h([401, 1], [403, 2]), h([401, 1], [0, 2]), h([401, 1], [401, hour - minute]), [], h([403, 1]), h([200, 1], [200, 1], [200, 1], [401, 2], [401, 2], [401, 2])].map((x) => judge(x, ends));
    return [r.join() === 'dead,works,unclear,unclear,over,unclear,unclear,unclear', r.join()];
  }],
  ['puzzle', 'Cloudflare’s puzzle is solved right, and one without end is refused', () => { const seed = Buffer.alloc(32, 7).toString('base64url'); let no = ''; try { solve({ seed, k: 8_000, g: 20_000 }); } catch (e) { no = e.message; } return [right(solve({ seed, k: 5, g: 3 })) && no.includes('puzzle'), no]; }],

  // Before and while it is made
  ['terms', 'without accepted terms, or with wrong settings, nothing is asked of Cloudflare', using({}, async (m) => {
    const a = await m.run('make', settings), wrong = join(m.home, 'wrong.json'), codes = []; writeFileSync(join(m.home, 'p.js'), 'export default { fetch: () => new Response("{}") };');
    for (const x of [{ name: '../x' }, { files: ['nothing.js'] }, { compatibilityDate: 'now' }, { answersAt: 'x' }, { compatibilityDate: '2020-01-01' }, { compatibilityflags: [] }]) { writeFileSync(wrong, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), files: ['p.js'], ...x })); const r = await m.run('make', wrong, '--terms-accepted'); codes.push(r.out.includes(Object.keys(x)[0] === 'files' ? 'nothing.js' : `"${Object.keys(x)[0]}"`) ? r.code : r.out); }
    return [a.code === 1 && /accepted Cloudflare's terms/.test(a.out) && codes.join() === '1,1,1,1,1,1' && !m.asked.length && !existsSync(m.file), `${a.out.slice(0, 100)} ${codes} ${m.asked}`];
  })],
  ['make', 'the program is in, it saw its key work, and only the owner can read the file', using({}, async (m) => {
    const r = await m.make(), mode = (f) => (statSync(f).mode & 0o777).toString(8);
    return [r.code === 0 && r.out.includes('Ready: https://small-program.new-name.workers.dev/') && mode(m.file) === '600' && mode(join(m.home, 'state')) === '700' && m.kept().key === KEY && (await until(m, 'waiting', 0)) === 'waiting', r.out];
  })],
  ['new-key', 'a key that is refused because it is new is tried again', using({ early: 4 }, async (m) => { const r = await m.make(); return [r.code === 0, r.out]; })],
  ['new-address', 'a new address that says 403 now and then: the link stays locked until three good answers in a row', using({ site: [403, 200, 200, 403, 200, 403] }, async (m) => { const r = await m.make(); return [r.code === 0 && m.c.site.length === 0 && m.asked.filter((x) => x === 'GET /workers/scripts').length === 10, `${r.out} ${m.asked.filter((x) => x === 'GET /workers/scripts').length}`]; })],
  ['go-on', 'an upload that Cloudflare refused: the link stays locked, and "go-on" uses the same account', using({ refuse: 1 }, async (m) => {
    const a = await m.make(), l = await m.run('link', 'small-program', '--to', join(m.home, 'l')), o = await m.run('open', 'small-program'), again = await m.make(), b = await m.run('go-on', settings), c = await m.run('go-on', settings);
    m.change({ ready: false }); const d = await m.run('go-on', settings); // over what is there already
    return [a.code === 1 && l.code === 1 && l.out.includes('stays locked') && o.code === 1 && !existsSync(join(m.home, 'opened')) && again.out.includes('already') && b.code === 0 && c.out.includes('finished') && d.code === 0 && !m.uploads.at(-1).migrations && m.asked.filter((x) => x === 'POST /provisioning/previews').length === 1, [a, l, o, again, b, c, d].map((x) => x.out).join(' | ')];
  })],
  ['never-well', 'a program that never answers well keeps the link locked', using({}, async (m) => { m.c.gone = true; const a = await m.make(), l = await m.run('link', 'small-program', '--to', join(m.home, 'l')); return [a.code === 1 && a.out.includes('stays locked') && l.code === 1, a.out]; })],
  ['other-link', 'a link that doesn’t lead to Cloudflare is not kept and not given on', using({ link: 'https://dash.cloudflare.com.example.net/claim?SECRET' }, async (m) => { const r = await m.make(); return [r.code === 1 && forgotten(m) && !m.uploads.length, r.out]; })],
  ['no-key-inside', 'without "watchesInside" the program never gets the key', using({}, async (m) => {
    const f = join(m.home, 'plain.json'); writeFileSync(join(m.home, 'p.js'), 'export default { fetch: () => new Response("hello") };'); writeFileSync(f, JSON.stringify({ name: 'small-program', files: ['p.js'], compatibilityDate: '2026-12-08', answersAt: '/' }));
    const r = await m.run('make', f, '--terms-accepted'); m.c.key = 401; const c = await m.run('check', 'small-program');
    return [r.code === 0 && !JSON.stringify(m.uploads).includes('SECRET') && !m.fromInside.length && c.code === 0, r.out + c.out];
  })],

  // The link
  ['link', 'the link comes only when asked for: into a file for its owner, or the browser, never into a log', using({}, async (m) => {
    await m.make(); const to = join(m.home, 'link.txt'), a = await m.run('link', 'small-program'), b = await m.run('link', 'small-program', '--to', to), again = await m.run('link', 'small-program', '--to', to), o = await m.run('open', 'small-program');
    return [a.code === 1 && a.out.includes('log') && b.code === 0 && readFileSync(to, 'utf8').trim() === LINK && (statSync(to).mode & 0o777) === 0o600 && again.code === 1 && o.code === 0 && !SECRET.test(readFileSync(join(m.home, 'opened'), 'utf8')) && readFileSync(join(m.home, 'page'), 'utf8').includes(`url=${LINK}"`) && readFileSync(join(m.home, 'rights'), 'utf8').startsWith('-rw-------') && !existsSync(readFileSync(join(m.home, 'opened'), 'utf8')), [a, b, again, o].map((x) => x.out).join(' | ')];
  })],
  ['link-fails', 'a browser that doesn’t open doesn’t show the link in its error', using({}, async (m) => { await m.make(); const o = await m.run('open', 'small-program'); return [o.code === 1 && o.out.includes('Use "link"'), o.out]; }, { HANDOVER_OPEN: '/nowhere' })],
  ['secret-in-error', 'an error from Cloudflare that repeats the key is cleaned before it is printed', using({ refuse: 1, words: `the token ${KEY} for ${ACCOUNT} at ${LINK} or SECRET-TOKEN-5678 \u001b[31m` }, async (m) => { const r = await m.make(); return [r.code === 1 && r.out.includes('(secret)') && !r.out.includes('\u001b'), r.out]; })],

  // The takeover
  ['watch', 'the takeover is seen, by the maker and by the program, and key and link are gone from the file', using({}, async (m) => {
    await m.make(); const w = m.run('watch', 'small-program'); await wait(1_500); const before = m.asked.length; m.c.key = 401; const r = await w, done = await until(m, 'taken', 0);
    return [r.code === 0 && /YOUR KEY IS DEAD, and the program still answers/.test(r.out) && r.out.includes('and says "taken"') && forgotten(m) && before > 5 && done === 'taken', `${r.code} ${r.out}`];
  })],
  ['still-works', 'a key that still works is said so, and nothing is removed', using({}, async (m) => { await m.make(); const r = await m.run('check', 'small-program'); return [r.code === 1 && r.out.includes('STILL WORKS') && !forgotten(m), r.out]; })],
  ['one-lives', 'one good answer among refusals means that the key lives', using({}, async (m) => { await m.make(); m.c.early = 14; const r = await m.run('check', 'small-program'); return [r.out.includes('STILL WORKS') && !forgotten(m), r.out]; })],
  ['not-clear', '403, 429, 500, silence and a redirect are never called dead, and nothing is removed', using({}, async (m) => { await m.make(); const seen = []; for (const k of [403, 429, 500, 'silent', 302, 'hang']) { m.c.key = k; const r = await m.run('check', 'small-program'); if (r.code !== 1 || !r.out.includes('NOT CLEAR') || forgotten(m)) seen.push(`${k} ${r.out}`); } return [!seen.length && !m.stolen.length, `${seen.join()} ${m.stolen.length}`]; })],
  ['near-the-end', 'a key refused at its end proves nothing, and the kit says so', using({}, async (m) => { await m.make(); m.change({ ends: [Date.now() + 110_000, Date.now() + hour] }); m.c.key = 401; const r = await m.run('check', 'small-program'); return [r.code === 1 && r.out.includes('PROVES NOTHING') && !r.out.includes('DEAD'), r.out]; })],
  ['slow-clock', 'a computer whose clock is behind doesn’t take the end for a takeover', using({}, async (m) => { await m.make(); m.c.key = 401; m.c.ahead = hour; const r = await m.run('check', 'small-program'); return [r.out.includes('PROVES NOTHING') && r.out.includes('its hour ended') === false && r.out.includes('Key and link are gone') && forgotten(m), r.out]; })],
  ['after-the-end', 'after the end every step removes key and link first', using({}, async (m) => {
    await m.make(); const seen = [];
    for (const [step, ...more] of [['check'], ['watch'], ['link', '--to', join(m.home, 'l')], ['open'], ['forget', '--sure']]) { m.change({ key: KEY, link: LINK, account: ACCOUNT, over: undefined, ends: [Date.now() - 1, Date.now() + minute] }); const r = await m.run(step, 'small-program', ...more); if (r.code !== 1 || !forgotten(m) || !r.out.includes('its hour ended')) seen.push(`${step} ${r.out}`); }
    return [!seen.length && !existsSync(join(m.home, 'l')) && !existsSync(join(m.home, 'opened')), seen.join()];
  })],
  ['watch-ends', 'a watch that sees nothing ends with the hour and removes key and link', using({}, async (m) => { await m.make(); m.change({ ends: [Date.now() + 4_000, Date.now() + hour] }); const r = await m.run('watch', 'small-program'); return [r.code === 1 && r.out.includes('Over: its hour ended') && forgotten(m), r.out]; })],
  ['closed', 'a dead key and a program that is gone may be no takeover', using({}, async (m) => { await m.make(); m.c.key = 401; m.c.gone = true; const r = await m.run('check', 'small-program'); return [r.code === 1 && r.out.includes('PROGRAM DOESN’T ANSWER') && forgotten(m), r.out]; })],
  ['forget', 'key and link go by hand only with --sure', using({}, async (m) => { await m.make(); const a = await m.run('forget', 'small-program'), kept = !forgotten(m), b = await m.run('forget', 'small-program', '--sure'); return [a.code === 1 && kept && b.code === 0 && forgotten(m), a.out + b.out]; })],

  // The program
  ['few-questions', 'however many people visit, the program asks Cloudflare once in five seconds', using({}, async (m) => { await m.make(); await wait(5_500); m.fromInside.length = 0; for (let i = 0; i < 3; i++) await Promise.all(Array.from({ length: 20 }, () => m.visit())); return [m.fromInside.length === 1, `${m.fromInside.length}`]; })],
  ['false-taken', 'a fault at Cloudflare that answers 401: strangers get nothing from a false "taken", and it is taken back', using({}, async (m) => {
    await m.make(); m.c.key = 401; const wrong = await until(m, 'taken', 20), s = await m.visit('/settings'), guess = await m.visit('/settings', 'undefined'); m.c.key = 200;
    const later = await until(m, 'waiting', 40), after = await m.visit('/settings');
    return [wrong === 'taken' && s.status === 403 && guess.status === 403 && s.text.includes('OWNER_WORD') && later === 'waiting' && after.text.includes('Not handed over'), `${wrong} ${s.status} ${guess.status} ${later}`];
  })],
  ['owner', 'after the takeover the settings open for the word that the owner added, and for no other', using({}, async (m) => {
    await m.make(); const early = await m.visit('/settings'); m.c.key = 401; await until(m, 'taken', 20); await m.add('OWNER_WORD', 'long random word'); const none = await m.visit('/settings'), wrong = await m.visit('/settings', 'long random wor'), good = await m.visit('/settings', 'long random word');
    return [early.text.includes('Not handed over') && none.status === 401 && wrong.status === 401 && good.status === 200, [early, none, wrong, good].map((x) => x.status).join()];
  })],
  ['shows-nothing', 'the program never shows key, account or link', using({}, async (m) => { await m.make(); const all = []; for (const p of ['/', '/settings', '/x', '/?key=1']) all.push((await m.visit(p)).text); return [!SECRET.test(all.join()) && all.length === 4, all.join()]; })],

  ['hangs', 'if Cloudflare doesn’t answer, visitors wait a second at the most, one question is open at a time, and it is given up', using({}, async (m) => {
    await m.make(); await wait(5_500); m.c.key = 'hang'; m.fromInside.length = 0; const times = [];
    for (let i = 0; i < 9; i++) { const from = Date.now(); await m.visit(); times.push(Date.now() - from); }
    const one = m.fromInside.length; await wait(6_500); await m.visit(); return [Math.max(...times) < 1_800 && one === 1 && m.fromInside.length === 2, `${times} ${one} ${m.fromInside.length}`];
  })],
  ['inside-redirect', 'the program’s question doesn’t follow a redirect, and the key goes nowhere else', using({}, async (m) => { await m.make(); await wait(5_500); m.c.inside = 302; m.fromInside.length = 0; await m.visit(); return [m.fromInside.length === 1 && !m.stolen.length, `${m.fromInside.length} ${m.stolen.length}`]; })],
  ['asks-less', 'once it says "taken" the program asks every half minute, and after the end no more', using({}, async (m) => {
    await m.make(); m.c.key = 401; await until(m, 'taken', 20); m.fromInside.length = 0; await wait(12_000); await m.visit(); const soon = m.fromInside.length;
    m.c.endsInside = `${Date.now() - 2 * hour},${Date.now() - 2 * hour}`; await m.restart(); m.fromInside.length = 0; const late = await until(m, 'taken', 20), n = m.fromInside.length; await wait(31_000); await m.visit();
    return [soon === 0 && late === 'taken' && m.fromInside.length === n, `${soon} ${late} ${n} ${m.fromInside.length}`];
  })],

  // Two steps at once, and steps that are cut off
  ['old-watch', 'a watch of an ended handover stops, and doesn’t touch the new one', using({}, async (m) => {
    await m.make(); const w = m.run('watch', 'small-program'); await wait(1_000); await m.run('forget', 'small-program', '--sure'); const again = await m.make(), r = await w, n = m.asked.length; await wait(1_000);
    return [again.code === 0 && r.code === 1 && r.out.includes('another window') && m.kept().key === KEY && !m.kept().over && m.asked.length === n, `${r.out} ${again.out}`];
  })],
  ['forget-wins', '"forget" while "make" is at work: key and link don’t come back', using({ site: Array(400).fill(403) }, async (m) => {
    const w = m.make(); while (!existsSync(m.file) || !m.kept().address) await wait(20); const f = await m.run('forget', 'small-program', '--sure'), r = await w;
    return [f.code === 0 && r.code === 1 && r.out.includes('another window') && forgotten(m) && Boolean(m.kept().over), `${f.out} ${r.out}`];
  })],
  ['two-makes', 'several "make" at once make one account', using({}, async (m) => { const r = await Promise.all(Array.from({ length: 6 }, () => m.make())); return [r.filter((x) => x.code === 0).length === 1 && m.asked.filter((x) => x === 'POST /provisioning/previews').length === 1, r.map((x) => x.out).join(' | ')]; })],
  ['cut-off', 'what a killed step left is removed, its lock doesn’t block for ever, and a damaged file shows nothing of itself', using({}, async (m) => {
    await m.make(); const rest = [`${m.file}.99999`, m.file.replace(/json$/, 'html')]; for (const f of rest) writeFileSync(f, KEY); const lock = m.file.replace(/json$/, 'lock'), dead = await new Promise((ok) => { const p = spawn('/usr/bin/true'); p.on('close', () => ok(p.pid)); }); symlinkSync(`${dead}-x`, lock);
    const r = await m.run('forget', 'small-program', '--sure'), clean = forgotten(m) && !rest.some((f) => existsSync(f)); writeFileSync(m.file, KEY); const d = await m.run('check', 'small-program'); return [r.code === 0 && clean && d.code === 1 && d.out.includes('damaged'), r.out + d.out];
  })],
  ['full-disk', 'with a full disk the verdict is said first, and key and link still go', using({}, async (m) => {
    await m.make(); m.c.key = 401; await until(m, 'taken', 20);
    const r = await new Promise((ok) => execFile('/bin/sh', ['-c', 'ulimit -f 0; exec "$0" "$@"', process.execPath, cli, 'check', 'small-program'], { env: { ...process.env, HANDOVER_TEST: m.at, HANDOVER_PACE: '0.02', HANDOVER_HOME: join(m.home, 'state') } }, (e, out, err) => ok({ code: e ? e.code : 0, out: out + err })));
    return [r.code === 0 && r.out.includes('YOUR KEY IS DEAD') && !SECRET.test(r.out) && forgotten(m) && !readdirSync(join(m.home, 'state')).length, `${r.code} ${r.out} ${readdirSync(join(m.home, 'state'))}`];
  })],
  ['slow-step', 'a step that is only slow keeps its lock, and the others wait', using({}, async (m) => {
    await m.make(); const lock = m.file.replace(/json$/, 'lock'); symlinkSync(`${process.pid}-x`, lock); let done = false; const f = m.run('forget', 'small-program', '--sure').then((r) => { done = true; return r; });
    await wait(2_500); const waited = !done && existsSync(m.file) && m.kept().key === KEY; rmSync(lock, { force: true }); const r = await f; return [waited && r.code === 0 && forgotten(m), `${waited} ${r.out}`];
  })],
  ['token-name', 'the claim token is hidden also if the name of the program is part of it', using({ link: 'https://dash.cloudflare.com/claim-preview?claimToken=long-small-program-token-1234', token: null, refuse: 1, words: 'no: long-small-program-token-1234' }, async (m) => { const r = await m.make(); return [r.code === 1 && r.out.includes('(secret)') && !r.out.includes('token-1234'), r.out]; })],
  ['page-gone', 'a page of "open" that is gone the moment a step looks at it stops nothing', using({}, async (m) => {
    // A link that leads nowhere is listed, but can't be looked at: just like a file that was removed in between.
    await m.make(); symlinkSync(join(m.home, 'nowhere'), m.file.replace(/json$/, 'html')); const to = join(m.home, 'l'), r = await m.run('link', 'small-program', '--to', to); return [r.code === 0 && existsSync(to), r.out];
  })],
  ['no-lock', 'without a lock the verdict still comes, and the kit says that key and link are still there', using({}, async (m) => {
    await m.make(); m.c.key = 401; await until(m, 'taken', 20); symlinkSync(`${process.pid}-x`, m.file.replace(/json$/, 'lock')); const r = await m.run('check', 'small-program'), f = await m.run('forget', 'small-program', '--sure');
    return [r.code === 1 && f.code === 1 && f.out.includes('COULD NOT BE REMOVED') && r.out.includes('YOUR KEY IS DEAD') && r.out.includes('COULD NOT BE REMOVED') && r.out.includes(m.file) && !r.out.includes('are gone'), r.out + f.out];
  })],
  ['dead-locks', 'many steps that find the lock of a dead one never work at the same time', using({}, async (m) => {
    const state = join(m.home, 'state'), log = join(m.home, 'log'); mkdirSync(state); symlinkSync('99999999-x', join(state, 'a.lock'));
    const code = `const { begun } = await import(${JSON.stringify(new URL('../src/store.mjs', import.meta.url).href)}); const { appendFileSync, symlinkSync } = await import('node:fs'); for (let i = 0; i < 40; i++) { begun('a', { id: 'x' }, () => { appendFileSync(${JSON.stringify(log)}, 'in\\n'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4); appendFileSync(${JSON.stringify(log)}, 'out\\n'); }); try { symlinkSync('99999999-' + process.pid + i, ${JSON.stringify(join(state, 'a.lock'))}); } catch {} }`;
    const ends = await Promise.all(Array.from({ length: 4 }, () => new Promise((ok) => execFile(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, HANDOVER_HOME: state }, timeout: 60_000 }, (e, _, err) => ok(e ? err : '')))));
    const seen = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []; return [!ends.join('') && seen.length === 320 && seen.every((x, i) => x === (i % 2 ? 'out' : 'in')), `${seen.length} ${ends.join(' ').slice(0, 300)}`];
  })],
  ['other-id', 'an old step doesn’t remove the key of a new handover', using({}, async (m) => {
    await m.make(); const said = await new Promise((ok) => execFile(process.execPath, ['--input-type=module', '-e', `const { forget } = await import(${JSON.stringify(new URL('../src/store.mjs', import.meta.url).href)}); console.log(forget('small-program', 'an-old-one', 'x'));`], { env: { ...process.env, HANDOVER_HOME: join(m.home, 'state') } }, (_, out, err) => ok(out + err)));
    return [said.trim() === 'false' && m.kept().key === KEY, said.slice(0, 200)];
  })],
  ['killed-make', 'a "make" that was killed while it wrote the key: every step removes that piece, and "forget" ends it', using({}, async (m) => {
    mkdirSync(join(m.home, 'state')); const piece = `${m.file}.99999`, begin = () => { writeFileSync(m.file, JSON.stringify({ id: 'x', began: Date.now() })); writeFileSync(piece, KEY); };
    begin(); const c = await m.run('check', 'small-program'), gone = !existsSync(piece); begin(); const f = await m.run('forget', 'small-program', '--sure');
    return [c.code === 1 && gone && f.code === 0 && f.out.includes('Given up') && forgotten(m) && !existsSync(m.file), `${c.out} ${gone} ${f.out}`];
  })],
  ['many-links', 'every file with the link is remembered, also if two are written at once, and never a file of yours', using({}, async (m) => {
    await m.make(); const notes = join(m.home, 'notes.txt'), to = Array.from({ length: 6 }, (_, i) => join(m.home, `l${i}`)); writeFileSync(notes, 'mine');
    const n = await m.run('link', 'small-program', '--to', notes); await Promise.all(to.map((t) => m.run('link', 'small-program', '--to', t))); await m.run('link', 'small-program', '--to', to[0]); const f = await m.run('forget', 'small-program', '--sure');
    return [n.code === 1 && to.every((t) => f.out.includes(t)) && !f.out.includes(notes) && readFileSync(notes, 'utf8') === 'mine', f.out];
  })],
  ['open-cut', 'if "open" is stopped, its page goes at once', using({}, async (m) => {
    await m.make(); const page = m.file.replace(/json$/, 'html'), p = spawn(process.execPath, [cli, 'open', 'small-program'], { env: { ...process.env, HANDOVER_TEST: m.at, HANDOVER_PACE: '1', HANDOVER_HOME: join(m.home, 'state'), HANDOVER_OPEN: join(m.home, 'opener') }, stdio: 'ignore' });
    for (let i = 0; i < 100 && !existsSync(join(m.home, 'rights')); i++) await wait(50);
    await wait(300); const there = existsSync(page); const over = new Promise((ok) => p.on('close', ok)); p.kill('SIGINT'); await over; return [there && !existsSync(page), `${there}`];
  })],
  ['cloudflares-clock', 'the watch ends by Cloudflare’s clock', using({}, async (m) => { await m.make(); m.change({ ends: [Date.now() + 5 * minute, Date.now() + 6 * minute] }); m.c.ahead = 10 * minute; const r = await m.run('watch', 'small-program'); return [r.code === 1 && r.out.includes('Over: its hour ended') && forgotten(m), r.out]; })],
  ['plain-words', 'only secrets are hidden: names in the link are not, and wrong settings show nothing of themselves', using({ link: `${LINK}&from=workers.dev&app=small-program` }, async (m) => {
    const r = await m.make(), f = join(m.home, 'bad.json'); writeFileSync(f, `{ "name": ${KEY} }`); const b = await m.run('make', f, '--terms-accepted'); return [r.out.includes('Ready: https://small-program.new-name.workers.dev/') && b.code === 1 && b.out.includes('no valid JSON') && !b.out.includes('SEC'), r.out + b.out];
  })],
  ['flicker', 'one failed visit right after the takeover doesn’t spoil the verdict', using({}, async (m) => { await m.make(); m.c.key = 401; m.c.site = [503, 403]; const r = await m.run('check', 'small-program'); return [r.code === 0 && m.c.site.length === 0, r.out]; })],
  ['link-left', 'a link that still stands in a file is named at the end', using({}, async (m) => { await m.make(); const to = join(m.home, 'link.txt'), w = m.run('watch', 'small-program'); await wait(500); await m.run('link', 'small-program', '--to', to); m.c.key = 401; const r = await w; return [r.code === 0 && r.out.includes(`still stands in ${to}`) && !r.out.includes('Key and link are gone') && forgotten(m), r.out]; })],
  ['over-a-minute', 'the fifteen questions come in five rounds with a pause between', using({}, async (m) => { await m.make(); m.times.length = 0; await m.run('check', 'small-program'); const gaps = m.times.slice(1).map((t, i) => t - m.times[i]).filter((g) => g > 200).length; return [m.times.length === 15 && gaps === 4, `${m.times.length} ${gaps}`]; })],

  // Odd answers and odd computers
  ['wrong-clock', 'with a clock that is far off no account is made', using({ ahead: 10 * minute }, async (m) => { const r = await m.make(); m.c.ahead = -2 * hour; const b = await m.make(); return [r.code === 1 && r.out.includes('10 minutes behind') && b.out.includes('120 minutes ahead') && !m.asked.includes('POST /provisioning/previews') && !existsSync(m.file), r.out + b.out]; })],
  ['odd-ends', 'an end that is over already, or has no time zone, is refused', using({ lasts: -1 }, async (m) => { const a = await m.make(); m.c.lasts = 24 * hour; m.c.zone = false; const b = await m.make(); m.c.zone = true; m.c.lasts = 4 * minute; const c = await m.make(); return [a.code === 1 && b.code === 1 && !m.uploads.length && !existsSync(m.file) && c.code === 1, a.out + b.out + c.out]; })],
  ['odd-address', 'an address that isn’t one is refused', using({ subdomain: 'x.example/' }, async (m) => { const r = await m.make(), c = await m.run('check', 'small-program'), w = await m.run('watch', 'small-program'); return [r.code === 1 && r.out.includes('no address') && c.out.includes('go-on') && w.out.includes('go-on') && !forgotten(m), r.out + c.out + w.out]; })],
  ['own-key', 'ready only when the key works for the maker and the program has seen it work', using({ after: 403 }, async (m) => { const a = await m.make(); m.c.after = undefined; m.c.inside = 401; const b = await m.run('go-on', settings), upload = m.uploads.at(-1); return [a.code === 1 && b.code === 1 && b.out.includes('200, new') && upload.subdomain.previews_enabled === false, a.out + b.out]; })],
  ['stopped-make', 'a "make" that was just stopped isn’t run over', using({}, async (m) => { mkdirSync(join(m.home, 'state')); writeFileSync(m.file, JSON.stringify({ id: 'x', began: Date.now() - minute })); const a = await m.make(); writeFileSync(m.file, JSON.stringify({ id: 'x', began: Date.now() - 3 * minute })); const b = await m.make(); return [a.code === 1 && a.out.includes('two minutes') && b.code === 0, a.out + b.out]; })],
  ['settings', 'flags go along, and other classes for a program that is in already are refused', using({}, async (m) => {
    const f = join(m.home, 's.json'), all = { ...JSON.parse(readFileSync(settings, 'utf8')), files: ['p.js'], compatibilityFlags: ['nodejs_compat'] }; writeFileSync(join(m.home, 'p.js'), readFileSync(fileURLToPath(new URL('../example/program.js', import.meta.url)))); writeFileSync(f, JSON.stringify(all));
    const a = await m.run('make', f, '--terms-accepted'); m.change({ ready: false }); writeFileSync(f, JSON.stringify({ ...all, classes: ['Mine'] })); const n = m.uploads.length, b = await m.run('go-on', f);
    return [a.code === 0 && m.uploads[0].compatibility_flags?.join() === 'nodejs_compat' && b.code === 1 && b.out.includes('classes changed') && m.uploads.length === n, a.out + b.out];
  })],

  // The kit itself
  ['only-cloudflare', 'the key can’t be sent to another address through the setting for the tests', async () => { const seen = []; for (const to of ['https://example.com', 'http://127.0.0.1.example.com:80', 'http://127.0.0.1:80@example.com']) { const r = await new Promise((ok) => { let out = ''; const p = spawn(process.execPath, [cli, 'check', 'x'], { env: { ...process.env, HANDOVER_TEST: to } }); p.stderr.on('data', (d) => { out += d; }); p.on('close', (code) => ok({ code, out })); }); if (r.code !== 1 || !r.out.includes('only name this computer')) seen.push(to); } return [!seen.length, seen.join()]; }],
];

const only = process.argv.slice(2), list = TESTS.filter(([n]) => !only.length || only.includes(n)), waitingFor = [...list], results = new Map();
await Promise.all(Array.from({ length: 6 }, async () => { for (let t; (t = waitingFor.shift()); ) try { results.set(t, await t[2]()); } catch (e) { results.set(t, [false, `stopped: ${e.stack.split('\n').slice(0, 2).join(' ')}`]); } }));
let wrong = 0;
for (const t of list) { const [ok, saw] = results.get(t); if (!ok) wrong++; console.log(`${ok ? 'ok   ' : 'WRONG'} ${t[0]}: ${t[1]}${ok ? '' : `\n        ${saw}`}`); }
console.log(list.length ? `\n${list.length - wrong} of ${list.length} as expected` : 'no such test');
process.exit(wrong || !list.length ? 1 : 0);
