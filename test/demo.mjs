// A whole handover on this computer, against an imitation of Cloudflare. The program itself runs in Cloudflare's own local runtime.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloudflare } from './imitation.mjs';

const at = (p) => fileURLToPath(new URL(p, import.meta.url)), home = mkdtempSync(join(tmpdir(), 'handover-demo-')), cf = await cloudflare({ early: 1 });
const run = (...args) => new Promise((ok) => { console.log(`\n$ handover ${args.map((a) => a.replace(/^.*\/(?=[^/]+$)/, '')).join(' ')}`); spawn(process.execPath, [at('../src/cli.mjs'), ...args], { stdio: 'inherit', cwd: home, env: { ...process.env, HANDOVER_TEST: cf.at, HANDOVER_PACE: '0.05', HANDOVER_HOME: home } }).on('close', ok); });
let ok = (await run('make', at('../example/settings.json'), '--terms-accepted')) === 0;
ok &&= (await run('link', 'small-program', '--to', 'link.txt')) === 0;
console.log('\n(You give the link to your customer and delete the file.)');
rmSync(join(home, 'link.txt'));
const watching = run('watch', 'small-program');
await new Promise((r) => setTimeout(r, 1_500));
console.log('\n(Your customer opens the link and takes the account over. Cloudflare’s imitation refuses your key from now on.)\n');
cf.c.key = 401;
ok &&= (await watching) === 0;
console.log(`\nWhat is left in your file: ${Object.keys(JSON.parse(readFileSync(join(home, 'small-program.json'), 'utf8'))).join(', ')}`);
console.log(`What the settings page says to a stranger: ${(await cf.visit('/settings')).text}`);
await cf.close();
rmSync(home, { recursive: true });
process.exit(ok ? 0 : 1);
