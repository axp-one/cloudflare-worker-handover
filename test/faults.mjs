// Breaks the kit on purpose, one rule at a time, each in its own copy, and runs the test written for that rule. Only if that test says WRONG was the fault noticed.
//   node test/faults.mjs [words from the name of a fault]
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const home = fileURLToPath(new URL('..', import.meta.url)), rule = 'src/program/handover-rule.js', inside = 'src/program/handover.js', cf = 'src/cloudflare.mjs', cli = 'src/cli.mjs', store = 'src/store.mjs', example = 'example/program.js';
// [what is broken, the test that must notice, file, text, instead, and perhaps more of the last three]
const FAULTS = [
  ['two refusals are a takeover', 'rule-three', rule, 'refused < 3', 'refused < 2'],
  ['a success doesn’t begin the count again', 'rule-three', rule, "if (status === 200) return { state: 'waiting', refused: 0, late: 0 };", "if (status === 200) return { ...before, state: 'waiting' };"],
  ['a new key counts as dead', 'rule-new', rule, "before.state !== 'waiting' || ", ''],
  ['403 counts as dead', 'rule-other', rule, 'if (status !== 401) return', 'if (status !== 401 && status !== 403) return'],
  ['silence counts as dead', 'rule-other', rule, 'if (status !== 401) return', 'if (status !== 401 && status !== 0) return'],
  ['the end of the key counts as a takeover', 'rule-end', rule, ' || now > Math.min(...ends) - NEAR_THE_END) return', ') return'],
  ['the end counts at once', 'rule-end', rule, 'now > Math.max(...ends) + AFTER_THE_END', 'now > Math.max(...ends)'],
  ['the time alone counts', 'rule-after', rule, '(status === 401 || status === 403 ? 1 : 0)', '1'],
  ['one refusal after the end is enough', 'rule-after', rule, 'late < 3', 'late < 1'],
  ['refusals before the end count for after it', 'rule-after', rule, '(before.late ?? 0)', '(before.late || before.refused)'],
  ['nothing counts after the end', 'rule-after', rule, 'if (now > Math.max(...ends) + AFTER_THE_END)', 'if (false)'],
  ['a wrong "taken" stays', 'rule-back', rule, "if (status === 200) return { state: 'waiting', refused: 0, late: 0 };\n  if (before.state === 'taken') return before;", "if (before.state === 'taken') return before;\n  if (status === 200) return { state: 'waiting', refused: 0, late: 0 };"],
  ['an end that is no time is believed', 'rule-no-end', rule, 'if (!ends.length || !ends.every((x) => Number.isSafeInteger(x) && x > 0)) return before;', ''],
  ['any refusal proves it', 'judge', cf, '!heard.every((h) => h.status === 401)', '!heard.some((h) => h.status === 401)'],
  ['no answer at all proves it', 'judge', cf, '!heard.length || ', ''],
  ['any puzzle is accepted', 'puzzle', cf, ' || k * g > 64_000_000', ' || k * g > 640_000_000'],
  ['nobody has to accept the terms', 'terms', cli, "if (!flags.has('--terms-accepted'))", 'if (false)'],
  ['settings are not checked first', 'terms', cli, "if (!/^\\/\\S*$/.test(s.answersAt ?? ''))", 'if (false)'],
  ['others can read the file', 'make', store, "{ mode: 0o600, flag: 'wx' }", "{ mode: 0o644, flag: 'wx' }"],
  ['others can look into the folder', 'make', store, 'chmodSync(FOLDER, 0o700);', 'chmodSync(FOLDER, 0o755);'],
  ['a new key is tried once', 'new-key', cf, 'i < 20; i++) { await wait(3_000)', 'i < 0; i++) { await wait(3_000)'],
  ['one good answer opens the link', 'new-address', cli, 'i < 60 && good < 3', 'i < 60 && good < 1'],
  ['good answers are counted, not in a row', 'new-address', cli, '? good + 1 : 0;', '? good + 1 : good;'],
  ['the link is not locked', 'go-on', cli, "if (!s.ready) throw new Stop('The program", "if (false) throw new Stop('The program"],
  ['a second account is made', 'go-on', cli, 'if (old && !old.over && old.key &&', 'if (false &&'],
  ['classes are said twice', 'go-on', cli, 'classes.length && !there', 'classes.length'],
  ['a program that never answers well is ready', 'never-well', cli, 'if (good < 3) throw', 'if (false) throw'],
  ['any link is believed', 'other-link', cf, " || new URL(claim.url).origin !== 'https://dash.cloudflare.com'", " || !claim.url.startsWith('https://dash.cloudflare.com')"],
  ['the program always gets the key', 'no-key-inside', cli, 'const inside = p.watchesInside ?', 'const inside = true ?'],
  ['the link goes into a log', 'link', cli, 'if (!to && !process.stdout.isTTY)', 'if (false)'],
  ['others can read the link’s file', 'link', store, "`${now.link}\\n`, { mode: 0o600, flag: 'wx' }", "`${l}\\n`, { flag: 'wx' }"],
  ['the link’s file overwrites another', 'link', store, "`${now.link}\\n`, { mode: 0o600, flag: 'wx' }", '`${now.link}\\n`, { mode: 0o600 }'],
  ['the browser’s error shows the link', 'link-fails', cli, "catch { throw new Stop('The browser didn’t open. Use \"link\"'); }", 'catch { console.error(l); throw new Stop(\'Use "link"\'); }'],
  ['Cloudflare’s words are printed as they come', 'secret-in-error', cli, "t.replaceAll(x, '(secret)')", 't'],
  ['the watch doesn’t remove the key', 'watch', store, 'const before = load(name), { key, link, token, account, ...rest } = before;', 'const before = load(name), rest = before;'],
  ['the program is never asked whether it noticed', 'watch', cli, '(s.inside && p.state !== \'taken\'))', 'false)'],
  ['a key that works is removed', 'still-works', cli, "if (verdict === 'works') {", "if (verdict === 'works') { forget(name, s.id, 'x');"],
  ['the last answer alone counts', 'one-lives', cf, "if (heard.slice(-QUESTIONS.length).some((h) => h.status === 200)) return 'works';", ''],
  ['403 is a dead key for the maker', 'not-clear', cf, '!heard.every((h) => h.status === 401)', '!heard.every((h) => h.status === 401 || h.status === 403)'],
  ['silence is a dead key for the maker', 'not-clear', cf, '!heard.every((h) => h.status === 401)', '!heard.every((h) => h.status === 401 || h.status === 0)'],
  ['the key follows a redirect', 'not-clear', cf, "method, redirect: 'manual'", "method, redirect: 'follow'", cf, "!heard.every((h) => h.status === 401)", "!heard.every((h) => h.status === 401 || h.status === 404)"],
  ['the end is forgotten', 'near-the-end', cf, "heard.every((h) => h.now < Math.min(...ends) - NEAR_THE_END) ? 'dead' : 'over'", "'dead'"],
  ['only this computer’s clock counts', 'slow-clock', cf, 'Math.max(Date.now(), date || 0)', 'Date.now()'],
  ['key and link stay after the end', 'after-the-end', cli, '${ENDED}. ${remove(name, s, ENDED)}. ${LATER(s)}`);\n  return s;', '${ENDED}. ${LATER(s)}`);\n  return s;'],
  ['key and link stay after the watch', 'watch-ends', cli, 'say(`Over: ${ENDED}. ${remove(name, s, ENDED)}.', 'say(`Over: ${ENDED}.'],
  ['a program that is gone was taken over', 'closed', cli, 'if (p.status !== 200) { say(', 'if (false) { say('],
  ['forget asks nothing', 'forget', cli, "if (!flags.has('--sure'))", 'if (false)'],
  ['every visit asks Cloudflare', 'few-questions', inside, "now - (kv.get('asked') ?? 0) >=", "now - 0 >="],
  ['the program never looks again', 'false-taken', inside, "const over = known.state === 'taken' &&", "const over = known.state === 'taken' ||"],
  ['"taken" alone opens the settings', 'false-taken', example, "if (!env.OWNER_WORD) return new Response('This", "if (!env.OWNER_WORD) return new Response('open', { status: 200 }); if (!env.OWNER_WORD) return new Response('This"],
  ['any word opens', 'owner', example, 'if (!crypto.subtle.timingSafeEqual(given, right))', 'if (false)'],
  ['the settings open before the takeover', 'owner', example, "if (state !== 'taken') return", 'if (false) return'],
  ['the program shows its key', 'shows-nothing', example, "hello: 'I am a small program'", 'hello: env.HANDOVER_KEY'],
  ['no pause between the rounds', 'over-a-minute', cf, 'if (i) await wait(15_000);', ''],
  ['a good answer long ago counts as now', 'judge', cf, 'heard.slice(-QUESTIONS.length)', 'heard'],
  ['the link stands in the list of programs', 'link', cli, '[...by.slice(1), page]', '[...by.slice(1), l]'],
  ['the page with the link stays', 'link', cli, '} finally { rmSync(page, { force: true }); }', '}'],
  ['others can read the page with the link', 'link', cli, "</a>\\n`, { mode: 0o600, flag: 'wx' }", "</a>\\n`, { flag: 'wx' }"],
  ['the claim token alone is printed', 'secret-in-error', cli, 's.token, s.account, ...parts', 's.account', ],
  ['signs that steer a terminal are printed', 'secret-in-error', cli, ".replace(/[\\p{Cc}\\p{Cf}]/gu, (c) => (c === '\\n' ? c : ' '))", ''],
  ['the maker waits for ever', 'not-clear', cf, 'signal: AbortSignal.timeout(PATIENCE)', 'signal: AbortSignal.timeout(100 * PATIENCE)'],
  ['key and link stay when Cloudflare says that the hour is over', 'slow-clock', cli, 'if (Math.max(...heard.map((h) => h.now)) >= Math.min(...s.ends)) say(', 'if (false) say('],
  ['visitors wait as long as Cloudflare', 'hangs', inside, 'const PATIENCE = 1_000;', 'const PATIENCE = 100_000;'],
  ['a new question while one is open', 'hangs', inside, '!this.#asking && now', 'now'],
  ['the program’s question is never given up', 'hangs', inside, 'AbortSignal.timeout(8_000)', 'AbortSignal.timeout(800_000)'],
  ['the program’s question follows a redirect', 'inside-redirect', inside, "redirect: 'manual'", "redirect: 'follow'"],
  ['after "taken" it asks as often as before', 'asks-less', inside, '6 * APART', 'APART'],
  ['it asks for ever', 'asks-less', inside, 'now > Math.max(...ends);', 'false;'],
  ['a watch goes on after the end of its handover', 'old-watch', cli, "now() < end) {\n    if (!isOurs(name, s.id)) throw new Stop(MEANWHILE);", 'now() < end) {'],
  ['a step ends whatever stands in the file', 'old-watch', store, 's.id === id', 'true', cli, "now() < end) {\n    if (!isOurs(name, s.id)) throw new Stop(MEANWHILE);", 'now() < end) {'],
  ['"make" writes back what was removed', 'forget-wins', store, 'if (!isOurs(name, state.id)) return false; ', '', cli, "    if (!isOurs(p.name, s.id)) throw new Stop(MEANWHILE);\n", '', cli, 'i < 60 && good < 3', 'i < 3 && good < 3', cli, 'if (good < 3) throw', 'if (false) throw'],
  ['two "make" don’t see each other', 'two-makes', cli, 'Date.now() - old.began < 120_000', 'false'],
  ['a killed step’s file stays', 'cut-off', store, 'const at = join(FOLDER, f);', 'const at = join(FOLDER, f); if (f) continue;'],
  ['a lock stays for ever', 'cut-off', store, '!runs(Number.parseInt(old, 10))', 'false'],
  ['a damaged file is shown', 'cut-off', store, "catch { throw new Error(`${fileOf(name)} can't", "catch (e) { throw new Error(`${e.message} ${fileOf(name)} damaged can't"],
  ['a full disk keeps the key', 'full-disk', store, 'if (isOurs(name, id)) rmSync(fileOf(name)); }', 'throw e; }'],
  ['other answers don’t begin the count again', 'rule-three', rule, 'return { ...before, refused: 0 };', 'return before;'],
  ['a slow step loses its lock', 'slow-step', store, '!runs(Number.parseInt(old, 10))', 'true'],
  ['a page that is just gone stops a step', 'page-gone', store, 'try { return Date.now() - statSync(at).mtimeMs; } catch { return 0; }', 'return Date.now() - statSync(at).mtimeMs;'],
  ['the name keeps the claim token open', 'token-name', cli, 'x.length >= 20)', "x.length >= 20 && !x.includes('small'))"],
  ['a step that couldn’t remove the key ends with 0', 'no-lock', cli, 'stuck = true; ', ''],
  ['without a lock there is no verdict', 'no-lock', cli, 'try { tidy(name); } catch { /* see above */ }', 'tidy(name);'],
  ['a dead lock is removed without a second look', 'dead-locks', store, "try { mkdirSync(right); try { if (owner() === old) unlinkSync(lock); } finally { rmdirSync(right); } }", 'try { Atomics.wait(nap, 0, 0, Math.random() * 12); unlinkSync(lock); }'],
  ['no lock at all', 'dead-locks', store, "if (e.code !== 'EEXIST') throw", 'break; if (false) throw'],
  ['an old step removes a new key', 'other-id', store, '  if (!isOurs(name, id)) return false;\n  const before', '  const before'],
  ['a piece with the key stays', 'killed-make', cli, 'try { tidy(name); } catch', 'try { ; } catch'],
  ['a "make" without a key can’t be given up', 'killed-make', cli, 'if (flags.has(\'--sure\') && unmade(what))', 'if (false)'],
  ['files of the link are lost', 'many-links', store, 'const now = load(name);', 'const now = load(name); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);', store, "if (e.code !== 'EEXIST') throw", 'break; if (false) throw'],
  ['your own file is called one of the link', 'many-links', store, 'write(name, now); throw e;', 'throw e;'],
  ['the page stays if "open" is stopped', 'open-cut', cli, "['SIGINT', 'SIGTERM', 'SIGHUP']", '[]'],
  ['the watch ends by this computer’s clock', 'cloudflares-clock', cli, 'Date.now() + Math.max(0, clock.ahead)', 'Date.now()'],
  ['every word of the link is hidden', 'plain-words', cli, 'x.length >= 20', 'x.length >= 8'],
  ['wrong settings are shown', 'plain-words', cli, "e.code ?? 'it is no valid JSON'", 'e.code ?? e.message'],
  ['a piece stays after a failed write', 'full-disk', store, 'rmSync(beside, { force: true }); throw e;', 'throw e;'],
  ['an end in four minutes is believed', 'odd-ends', cf, 't > Date.now() + 5 * 60_000', 't > Date.now()'],
  ['one failed visit is the last word', 'flicker', cli, '(p.status !== 200 || (s.inside', '(p.status === 200 && (s.inside'],
  ['a link in a file is not named', 'link-left', cli, 'return there.length ?', 'return false ?'],
  ['the clock is not compared', 'wrong-clock', cf, 'if (Math.abs(clock.ahead) > 60_000) throw', 'if (false) throw'],
  ['a failed "make" is in the way', 'wrong-clock', cli, 'catch (e) { drop(p.name, id); throw e; }', 'catch (e) { throw e; }'],
  ['an end that is over is believed', 'odd-ends', cf, 't > Date.now() + 5 * 60_000', 'Number.isFinite(t)'],
  ['an end without a zone is believed', 'odd-ends', cf, "/(Z|[+-]\\d\\d:?\\d\\d)$/i.test(t ?? '')", 'true'],
  ['any address is believed', 'odd-address', cli, "if (!/^[a-z0-9-]+$/.test(subdomain ?? '')) throw", 'if (false) throw'],
  ['a check without an address', 'odd-address', cli, 'if (!s.address) throw', 'if (false) throw'],
  ['a key that doesn’t work for the maker is ready', 'own-key', cli, 'last.good && key.status === 200', 'last.good'],
  ['a program that hasn’t seen the key work is ready', 'own-key', cli, "(!s.inside || state === 'waiting')", 'true'],
  ['addresses for previews are open', 'own-key', cli, 'previews_enabled: false', 'previews_enabled: true'],
  ['a "make" that was just stopped is run over', 'stopped-make', cli, 'Date.now() - old.began < 120_000', 'Date.now() - old.began < 1_000'],
  ['flags are dropped', 'settings', cli, 'compatibility_flags: p.flags, ', ''],
  ['changed classes are sent', 'settings', cli, 'if (there && s.classes &&', 'if (false &&'],
  ['settings nobody knows are passed over', 'terms', cli, 'if (!KNOWN.includes(x)) throw', 'if (false) throw'],
  ['an old day is taken', 'terms', cli, "s.compatibilityDate < '2024-04-03'", 'false'],
  ['classes of the old kind', 'make', cli, 'new_sqlite_classes: classes', 'new_classes: classes'],
  ['the key can go to another address', 'only-cloudflare', cf, "if (TEST && !/^http:\\/\\/127\\.0\\.0\\.1:\\d+$/.test(TEST))", "if (TEST && !TEST.startsWith('http'))"],
];

const words = process.argv.slice(2).join(' '), list = FAULTS.filter(([w]) => w.includes(words)), waiting = [...list], results = new Map();
const run = (folder, test) => new Promise((ok) => { let out = ''; const p = spawn(process.execPath, ['test/try.mjs', test], { cwd: folder, timeout: 170_000 }); for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; }); p.on('close', () => ok(out)); });
await Promise.all(Array.from({ length: Math.max(2, availableParallelism() - 2) }, async () => {
  for (let f; (f = waiting.shift()); ) {
    const [what, test, ...changes] = f, folder = mkdtempSync(join(tmpdir(), 'handover-fault-'));
    for (const x of ['src', 'test', 'example', 'package.json']) cpSync(join(home, x), join(folder, x), { recursive: true });
    symlinkSync(join(home, 'node_modules'), join(folder, 'node_modules'));
    let missing = '';
    for (let i = 0; i < changes.length; i += 3) {
      const [file, text, instead] = changes.slice(i, i + 3), at = join(folder, file), before = readFileSync(at, 'utf8');
      if (!before.includes(text)) { missing = text; break; }
      writeFileSync(at, before.replace(text, () => instead));
    }
    const out = missing ? '' : await run(folder, test);
    results.set(f, missing ? `no such text: ${missing}` : out.includes(`WRONG ${test}`) && !/stopped: |SyntaxError/.test(out) ? '' : `the test said: ${out.slice(0, 200) || 'nothing'}`);
    rmSync(folder, { recursive: true });
  }
}));
for (const f of list) console.log(`${results.get(f) ? 'NOT NOTICED' : 'noticed    '} ${f[0]} (${f[1]})${results.get(f) ? `\n              ${results.get(f)}` : ''}`);
const bad = list.filter((f) => results.get(f)).length;
console.log(`\n${list.length - bad} of ${list.length} faults noticed, each by the test written for its rule`);
process.exitCode = bad || !list.length ? 1 : 0;
