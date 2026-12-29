#!/usr/bin/env node
// handover <step> <file or name>
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { API, ask, clock, judge, must, newAccount, tryKey, wait } from './cloudflare.mjs';
import { begun, drop, fileOf, forget, isOurs, linkInto, load, pageOf, save, tidy } from './store.mjs';

const HELP = `Put a program into a new Cloudflare account, let your customer take it over, and see that your own key is dead.

  handover make <settings.json> --terms-accepted   makes the account and puts the program in
  handover go-on <settings.json>                   finishes an account that was made but not filled
  handover open <name>                             opens the takeover page in your browser
  handover link <name> --to <file>                 writes the link into a new file that only you can read
  handover link <name>                             shows the link, only in a terminal
  handover watch <name>                            waits for the takeover, checks that your key is dead, and removes key and link
  handover check <name>                            the same check once, now
  handover forget <name> --sure                    removes key and link before the time is over

--terms-accepted: a person has read and accepted Cloudflare's terms (https://www.cloudflare.com/terms/)
and its privacy policy (https://www.cloudflare.com/privacypolicy/). Nothing is asked of Cloudflare before that.

Ends with 0 when the step is done, 1 when it isn't. "check" and "watch" end with 0 only when your key is dead because of the takeover.`;

class Stop extends Error {}
/** Everything this program prints goes through here. Key, link and account never do, whoever wrote the sentence. */
const secrets = new Set();
const clean = (s) => [...secrets].sort((a, b) => b.length - a.length).reduce((t, x) => t.replaceAll(x, '(secret)'), String(s)).replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? c : ' '));
const say = (s) => console.log(clean(s));
function hide(s) {
  const url = s.link && new URL(s.link), parts = url ? [...url.searchParams.values(), ...url.search.slice(1).split(/[&=]/), ...url.pathname.split('/'), url.hash.slice(1)].filter((x) => x.length >= 20) : [];
  // The parts of the link that are long enough to be a key of their own. Also as they look inside an address.
  for (const x of [s.key, s.link, s.token, s.account, ...parts]) if (x) { secrets.add(x); secrets.add(encodeURIComponent(x)); }
  return s;
}
const time = (ms) => new Date(ms).toISOString().slice(11, 16);

const KNOWN = ['name', 'files', 'compatibilityDate', 'compatibilityFlags', 'answersAt', 'watchesInside', 'bindings', 'classes'];
/** The settings of a program, checked before anything is asked of Cloudflare. */
function settingsOf(file) {
  let s;
  try { s = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Stop(`${file} can't be read: ${e.code ?? 'it is no valid JSON'}`); } // the whole error would show a piece of the file
  for (const x of Object.keys(s)) if (!KNOWN.includes(x)) throw new Stop(`"${x}" is no setting this kit knows. It knows ${KNOWN.join(', ')}`);
  if (!/^[a-z0-9]([a-z0-9-]{0,52}[a-z0-9])?$/.test(s.name ?? '')) throw new Stop('"name" has to be small letters, digits and dashes');
  if (!Array.isArray(s.files) || !s.files.length) throw new Stop('"files" has to name the files of the program, the main one first');
  if (!/^\d{4}-\d\d-\d\d$/.test(s.compatibilityDate ?? '')) throw new Stop('"compatibilityDate" has to be a day, such as 2026-12-08');
  if (s.watchesInside && s.compatibilityDate < '2024-04-03') throw new Stop('With "watchesInside" the "compatibilityDate" has to be 2024-04-03 or later');
  if (!/^\/\S*$/.test(s.answersAt ?? '')) throw new Stop('"answersAt" has to be a path of the program that answers with 200, such as "/"');
  const read = (at) => { try { return readFileSync(at, 'utf8'); } catch (e) { throw new Stop(`${at} can't be read: ${e.code}`); } };
  const code = s.files.map((f) => [f, read(join(dirname(file), f))]);
  if (s.watchesInside) for (const f of ['handover.js', 'handover-rule.js']) code.push([f, read(join(import.meta.dirname, 'program', f))]);
  return { ...s, code, classes: s.classes ?? [], bindings: s.bindings ?? [], flags: s.compatibilityFlags ?? [] };
}

/** What a step works on. After the end key and link are removed, whatever the step was. */
function begin(name) {
  if (!/^[a-z0-9-]+$/.test(name ?? '')) throw new Stop(HELP);
  // On a full disk, or beside a step that hangs, the verdict matters more than tidying up. The end says what couldn't be removed.
  try { tidy(name); } catch { /* see above */ }
  const s = load(name);
  if (!s) throw new Stop(`There is no handover called "${name}"`);
  if (s.over) throw new Stop(`That handover is over: ${s.over}. ${left(s)}`);
  if (!s.key) throw new Stop('Its account isn’t made yet. If no "make" is running, start it again in two minutes, or give it up with "forget --sure"');
  hide(s);
  if (Date.now() >= Math.min(...s.ends)) throw new Stop(`That handover is over: ${ENDED}. ${remove(name, s, ENDED)}. ${LATER(s)}`);
  return s;
}
const ENDED = 'its hour ended before this computer saw a takeover';
const LATER = (s) => `If the program still answers half an hour from now, somebody most likely took it over (Cloudflare says that it deletes an account nobody took, but not when): ${s.address || 'it never got an address'}`;
const DEAD = 'taken over, and the key was refused before its end';

const MEANWHILE = 'This handover was ended or begun anew in another window meanwhile, so this step stops';
/** What may still be on this computer. The kit wrote the link's file, but it is yours by now. */
const left = (s) => { const there = (s.links ?? []).filter((f) => existsSync(f)); return there.length ? `The key is gone from this computer, but the link still stands in ${there.join(' and ')}: delete that yourself` : 'Key and link are gone from this computer'; };
/** Whether key and link are still there although they had to go. Then no step ends with 0. */
let stuck = false;
/** Removes key and link, and says so only if it is true. */
function remove(name, s, how) {
  try { const before = forget(name, s.id, how); return before ? left(before) : MEANWHILE; } catch (e) { stuck = true; return `KEY AND LINK COULD NOT BE REMOVED (${e.code ?? e.message}). Delete ${fileOf(name)} yourself`; }
}
/** Saves, or stops if another step ended this handover. */
const keep = (name, s) => { if (!save(name, s)) throw new Stop(MEANWHILE); };

async function make(file, flags) {
  const p = settingsOf(file);
  if (!flags.has('--terms-accepted')) throw new Stop(HELP.split('\n\n')[2]);
  const id = randomUUID();
  // First the file, then the account: without the file nobody could take over what was made.
  begun(p.name, { id, began: Date.now() }, (old) => {
    if (old && !old.over && !old.key && Date.now() - old.began < 120_000) throw new Stop(`Another "make" of "${p.name}" is running, or was stopped less than two minutes ago`);
    if (old && !old.over && old.key && Date.now() < Math.min(...old.ends)) throw new Stop(`There is a handover called "${p.name}" already, and it isn't over. ${old.ready ? '' : '"go-on" finishes it'}`);
  });
  say('Solving Cloudflare’s puzzle, some seconds ...');
  let s;
  try { s = hide({ id, ...await newAccount(), address: '', ready: false }); } catch (e) { drop(p.name, id); throw e; }
  keep(p.name, s);
  await fill(p, s);
}
async function goOn(file) {
  const p = settingsOf(file), s = begin(p.name);
  if (s.ready) throw new Stop('That one is finished');
  await fill(p, s);
}
/** Ends a handover whose "make" never got as far as the key, and gives whether it was one. */
const unmade = (name) => { const s = /^[a-z0-9-]+$/.test(name) && load(name); return Boolean(s && !s.over && !s.key && drop(name, s.id)); };
/** Puts the program in, gives it its address, and waits until it answers well several times in a row. */
async function fill(p, s) {
  const scripts = `/accounts/${s.account}/workers/scripts`, there = (await must('GET', scripts, undefined, s.key)).some((x) => x.id === p.name);
  const classes = [...p.classes, ...(p.watchesInside ? ['Handover'] : [])];
  if (there && s.classes && s.classes.join() !== classes.join()) throw new Stop(`The classes changed since the program was put in (${s.classes.join(', ') || 'none'}). This kit can't do that. End this one with "forget --sure" and make a new one`);
  s.classes = classes;
  keep(p.name, s);
  const text = { HANDOVER_API: API, HANDOVER_ENDS: s.ends.join() }, secret = { HANDOVER_KEY: s.key, HANDOVER_ACCOUNT: s.account };
  const inside = p.watchesInside ? [{ type: 'durable_object_namespace', name: 'HANDOVER', class_name: 'Handover' }, ...Object.entries(text).map(([name, t]) => ({ type: 'plain_text', name, text: t })), ...Object.entries(secret).map(([name, t]) => ({ type: 'secret_text', name, text: t }))] : [];
  const form = new FormData();
  // Said twice, Cloudflare would refuse the classes: they are there already.
  form.set('metadata', new Blob([JSON.stringify({ main_module: p.files[0], compatibility_date: p.compatibilityDate, compatibility_flags: p.flags, bindings: [...p.bindings, ...inside], ...(classes.length && !there ? { migrations: { new_tag: 'v1', new_sqlite_classes: classes } } : {}) })], { type: 'application/json' }));
  for (const [name, body] of p.code) form.set(name, new File([body], name, { type: 'application/javascript+module' }));
  await must('PUT', `${scripts}/${p.name}`, form, s.key);
  await must('POST', `${scripts}/${p.name}/subdomain`, { enabled: true, previews_enabled: false }, s.key);
  const { subdomain } = await must('GET', `/accounts/${s.account}/workers/subdomain`, undefined, s.key);
  if (!/^[a-z0-9-]+$/.test(subdomain ?? '')) throw new Error('Cloudflare named no address');
  s.address = `https://${p.name}.${subdomain}.workers.dev${p.answersAt}`;
  s.inside = Boolean(p.watchesInside);
  keep(p.name, s);
  say('The program is in. Waiting until it answers well three times in a row ...');
  let good = 0, last;
  for (let i = 0; i < 60 && good < 3; i++) {
    if (i) await wait(3_000);
    if (!isOurs(p.name, s.id)) throw new Stop(MEANWHILE);
    last = await visit(s);
    const key = await ask('GET', scripts, undefined, s.key);
    good = last.good && key.status === 200 ? good + 1 : 0;
  }
  if (good < 3) throw new Error(`It didn't answer well within three minutes (last: ${last.said}). The link stays locked. "go-on" tries again`);
  s.ready = true;
  keep(p.name, s);
  say(`Ready: ${s.address}\nIt has to be taken over before ${time(Math.min(...s.ends) - 4 * 60_000)} UTC. After that the kit can't tell a takeover from the end, and at ${time(Math.min(...s.ends))} UTC the account ends: Cloudflare deletes what nobody took.\nNext: "handover watch ${p.name}" in one window, and "open" or "link" when your customer is there.`);
}
/** What the program itself says at its address. With `watchesInside` it has to have seen the key work. */
async function visit(s) {
  const to = new URL(s.address), test = process.env.HANDOVER_TEST;
  try {
    const r = await fetch(test ? `${test}/site/${to.host}${to.pathname}${to.search}` : to, { redirect: 'manual', headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(20_000) });
    const state = s.inside ? (await r.json().catch(() => ({})))?.state : await r.body?.cancel();
    return { status: r.status, state, good: r.status === 200 && (!s.inside || state === 'waiting'), said: `${r.status}${state ? `, ${state}` : ''}` };
  } catch (e) { return { status: 0, good: false, said: e.cause?.code ?? e.name }; }
}

function linkOf(name) {
  const s = begin(name);
  if (!s.ready) throw new Stop('The program hasn’t answered well yet, so the link stays locked. "go-on" tries again');
  return s;
}
function link(name, flags, to) {
  if (flags.has('--to') && !to) throw new Stop('--to needs a file');
  if (!to && !process.stdout.isTTY) throw new Stop('This doesn’t go to a terminal, so the link could end in a log. Use --to <file>');
  const s = linkOf(name), l = s.link;
  if (!to) return void process.stdout.write(`${l}\n`); // the only place that prints it
  let done;
  try { done = linkInto(name, s.id, resolve(to)); } catch (e) { throw new Stop(`${to} can't be written: ${e.code ?? e.message}`); }
  if (!done) throw new Stop(MEANWHILE);
  say(`Written into ${to}. Whoever has this link owns the account. Give it to your customer only, and delete the file`);
}
async function open(name) {
  const { link: l } = linkOf(name), page = pageOf(name), by = process.env.HANDOVER_TEST ? [process.env.HANDOVER_OPEN] : { darwin: ['open'], win32: ['rundll32', 'url.dll,FileProtocolHandler'] }[process.platform] ?? ['xdg-open'];
  // Not the link itself: whoever may list the programs on this computer would see it. A page only you can read leads there, for some seconds.
  const safe = l.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  rmSync(page, { force: true });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { rmSync(page, { force: true }); process.exit(1); });
  try {
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${safe}"><title>To Cloudflare</title><a href="${safe}">To Cloudflare</a>\n`, { mode: 0o600, flag: 'wx' });
    execFileSync(by[0], [...by.slice(1), page], { stdio: 'ignore' });
    say('The takeover page opens in your browser ...');
    await wait(15_000);
  } catch { throw new Stop('The browser didn’t open. Use "link"'); } finally { rmSync(page, { force: true }); }
  say('If it didn’t open, use "link"');
}

/** Asks fifteen times over a minute, says what was heard, and removes key and link once the key is dead. */
const finished = (s) => { if (!s.address) throw new Stop('The program was never put in completely. "go-on" finishes it, and "forget --sure" gives it up'); return s; };
async function check(name, s = finished(begin(name))) {
  const heard = await tryKey(s), verdict = judge(heard, s.ends);
  for (const what of new Set(heard.map((h) => h.what))) say(`  your key, ${what}: ${heard.filter((h) => h.what === what).map((h) => h.status || 'no answer').join(', ')}`);
  if (verdict === 'works') { say('YOUR KEY STILL WORKS. Nobody has taken the account over'); return 1; }
  if (verdict === 'unclear') { say('NOT CLEAR. Only 401, to every question for a whole minute, says that a key is dead. Look again now'); return 1; }
  if (verdict === 'over') { say(`IT PROVES NOTHING. The key is refused, but its time is up at ${time(Math.min(...s.ends))} UTC, and then every key is refused`); if (Math.max(...heard.map((h) => h.now)) >= Math.min(...s.ends)) say(`${remove(name, s, ENDED)}. ${LATER(s)}`); return 1; }
  let p = await visit(s);
  // Around a takeover an address can say 403 for some seconds. And the program asks for itself, only when somebody visits, and needs three refusals.
  for (let i = 0; i < 10 && (p.status !== 200 || (s.inside && p.state !== 'taken')); i++) { await (p.status === 200 ? new Promise((ok) => setTimeout(ok, 6_000)) : wait(6_000)); p = await visit(s); }
  if (p.status !== 200) { say(`YOUR KEY IS DEAD, BUT THE PROGRAM DOESN’T ANSWER (${p.said}). That may be no takeover: Cloudflare may have closed the account. Ask your customer`); say(remove(name, s, 'the key was refused before its end, and the program didn’t answer')); return 1; }
  say(`YOUR KEY IS DEAD, and the program still answers${p.state === 'taken' ? ' and says "taken"' : ''}: it was taken over.${s.inside && p.state !== 'taken' ? ` THE PROGRAM ITSELF HASN’T NOTICED (it says "${p.state}"). Look at its address again in a minute.` : ''}\n${s.address}`);
  say(remove(name, s, DEAD));
  return 0;
}
async function watch(name) {
  const s = finished(begin(name)), end = Math.min(...s.ends), now = () => Date.now() + Math.max(0, clock.ahead);
  say(`Watching until ${time(end)} UTC. If you stop this, run "handover forget ${name} --sure" before then, so that key and link don't stay`);
  while (now() < end) {
    if (!isOurs(name, s.id)) throw new Stop(MEANWHILE);
    const [{ status }] = await tryKey(s, 1);
    if (status === 401) {
      say('The key was refused. Looking closer ...');
      const code = await check(name, s);
      if (stuck || !isOurs(name, s.id)) return code;
    }
    await wait(Math.min(10_000, Math.max(0, end - now())));
  }
  say(`Over: ${ENDED}. ${remove(name, s, ENDED)}. ${LATER(s)}`);
  return 1;
}

const [step, what, ...rest] = process.argv.slice(2), flags = new Set(rest), to = rest[rest.indexOf('--to') + 1];
const steps = {
  make: () => make(what, flags), 'go-on': () => goOn(what), open: () => open(what), link: () => link(what, flags, flags.has('--to') ? to : undefined), watch: () => watch(what), check: () => check(what),
  forget: () => { if (flags.has('--sure') && unmade(what)) return void say('Given up. If its account was made already, Cloudflare deletes it by itself'); const s = begin(what); if (!flags.has('--sure')) throw new Stop(`Whoever has the link already can use it until ${time(Math.min(...s.ends))} UTC. If nobody has it, nobody can take the account over any more. If it was taken over, "check" does this by itself. Otherwise add --sure`); say(`${remove(what, s, 'key and link were removed by hand')}. Whoever has the link already can use it until ${time(Math.min(...s.ends))} UTC. ${s.inside ? 'The program still holds the key until it is taken over or deleted' : ''}`); },
};
if (!Object.hasOwn(steps, step ?? '') || !what) { console.error(HELP); process.exitCode = 1; } else {
  try { process.exitCode = (await steps[step]()) || Number(stuck); } catch (e) { console.error(clean(e.message)); process.exitCode = 1; }
}
