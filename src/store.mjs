// The file with key and link. Only its owner can read it. Two steps may run at once, so each change reads the file again first, under a lock.
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** So often a step looks whether the lock is free, every ten milliseconds: about twenty seconds. */
const TRIES = process.env.HANDOVER_TEST ? 400 : 1_500;
const FOLDER = process.env.HANDOVER_HOME ?? join(homedir(), '.handover');
export const fileOf = (name) => join(FOLDER, `${name}.json`);
/** A page that leads the browser to the link, for some seconds. See "open". */
export const pageOf = (name) => join(FOLDER, `${name}.html`);
export function load(name) {
  if (!existsSync(fileOf(name))) return undefined;
  // The error of JSON.parse would show a piece of the file.
  try { return JSON.parse(readFileSync(fileOf(name), 'utf8')); } catch { throw new Error(`${fileOf(name)} can't be read. If it is damaged, delete it: it may hold a key and a link`); }
}
/** Whatever a step that was killed left beside the file. The page of "open" may be in use for some seconds, so only the end removes it at once. */
function sweep(name, all) {
  for (const f of readdirSync(FOLDER)) {
    const at = join(FOLDER, f);
    // It may be gone a moment later.
    const age = () => { try { return Date.now() - statSync(at).mtimeMs; } catch { return 0; } };
    if ((f.startsWith(`${name}.json.`) && /^\d+$/.test(f.slice(name.length + 6))) || (f === `${name}.html` && (all || age() > 20_000))) rmSync(at, { force: true });
  }
}
/** Whether the program with this number still runs. */
const runs = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
/**
 * Does `go` while no other step can change the file. The lock is a link that leads nowhere: it is made in one piece, and its text says whose it is.
 * Only the lock of a program that no longer runs is taken away. One that is only slow keeps it, or it could wake up later and spoil a new handover.
 */
function alone(name, go) {
  mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
  chmodSync(FOLDER, 0o700);
  const lock = join(FOLDER, `${name}.lock`), nap = new Int32Array(new SharedArrayBuffer(4));
  const owner = () => { try { return readlinkSync(lock); } catch { return ''; } };
  for (let i = 0; ; i++) {
    try { symlinkSync(`${process.pid}-${randomUUID()}`, lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw new Error(`${lock} can't be made: ${e.code}`);
      if (i > TRIES) throw new Error(`Another step has been at work on "${name}" for a while. If none is running, delete ${lock}`);
      const old = owner();
      if (old && !runs(Number.parseInt(old, 10))) {
        // Two may see the same dead lock. Only one gets the right to remove it, and looks again whether it is still that one.
        const right = `${lock}.${old}`;
        try { mkdirSync(right); try { if (owner() === old) unlinkSync(lock); } finally { rmdirSync(right); } } catch { /* another one has the right */ }
      }
      Atomics.wait(nap, 0, 0, 10);
    }
  }
  try { return go(); } finally { rmSync(lock, { force: true }); }
}
/** Removes what killed steps left, before a step begins. */
export const tidy = (name) => { if (existsSync(FOLDER)) alone(name, () => sweep(name)); };
function write(name, state, all) {
  sweep(name, all);
  // Written beside it and then moved: never half a file, and never readable for others, not even for a moment.
  const beside = `${fileOf(name)}.${process.pid}`;
  try {
    writeFileSync(beside, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    renameSync(beside, fileOf(name));
  } catch (e) { rmSync(beside, { force: true }); throw e; }
}
/** The file of a new handover, unless `inTheWay` says no to what is there. */
export const begun = (name, state, inTheWay) => alone(name, () => { inTheWay(load(name)); write(name, state); });
/** Whether the file still belongs to the handover this step began with. */
export const isOurs = (name, id) => { const s = load(name); return Boolean(s && !s.over && s.id === id); };
/** Saves, or gives false if the handover was ended or replaced meanwhile. */
export const save = (name, state) => alone(name, () => { if (!isOurs(name, state.id)) return false; write(name, state); return true; });
/** Key, link and account number go. What came out stays. Gives what stood there, or false if the file belongs to another handover by now. */
export const forget = (name, id, how) => alone(name, () => {
  if (!isOurs(name, id)) return false;
  const before = load(name), { key, link, token, account, ...rest } = before;
  // If there is no room to write, the file can still be removed. (Without room for the lock not even that: then the step says so.)
  try { write(name, { ...rest, over: how, at: new Date().toISOString() }, true); } catch (e) { if (!['ENOSPC', 'EDQUOT', 'EFBIG'].includes(e.code)) throw e; if (isOurs(name, id)) rmSync(fileOf(name)); }
  return before;
});
/** A handover whose account was never made. */
export const drop = (name, id) => alone(name, () => { if (!isOurs(name, id)) return false; sweep(name, true); rmSync(fileOf(name)); return true; });
/**
 * Writes the link into a file of the user. It is remembered first, so that the end can name it, and forgotten again if it wasn't written.
 * Gives false if the handover was ended or replaced meanwhile.
 */
export const linkInto = (name, id, to) => alone(name, () => {
  if (!isOurs(name, id)) return false;
  const now = load(name);
  write(name, { ...now, links: [...new Set([...(now.links ?? []), to])] });
  try { writeFileSync(to, `${now.link}\n`, { mode: 0o600, flag: 'wx' }); } catch (e) { write(name, now); throw e; }
  return true;
});
