# What this has gone through

**This version has never met the real Cloudflare.**

| Command | What it does | Last result, 29 December 2026 |
|---|---|---|
| `npm test` | The rules, against an imitation of Cloudflare. The program runs in Cloudflare's own local runtime, with the files, day, flags and classes that were uploaded; other kinds of `bindings` are not imitated | 63 of 63 ([output](results/tests.txt)) |
| `npm run faults` | Breaks the kit in 113 ways, one at a time, and looks whether the test for that rule notices | 113 of 113 ([output](results/faults.txt)) |
| `npm start` | One whole handover | [output](results/demo.txt) |

One test alone: `node test/try.mjs watch`. The imitation was written by the same author as the kit, so it can share its mistakes.

A second reader, a program that hadn't written the kit, attacked the first version and found 20 faults: steps that overwrote each other's file, a verdict lost to one failed visit, a link that other users of the computer could see. They were repaired, and the tests from `hangs` to `settings` come from that report. A second look at the repairs found five more, among them a slow step that could still remove a new handover's file. Since then a step keeps its lock for as long as it runs. A third look found two small ones. No person outside has looked at it.

 **Not tried:** `link` in a real terminal, `open` with a real browser, Linux and Windows.

## Seen at the real Cloudflare

An older version of this code did two real takeovers, on 24 and 25 December 2026, with one person and one login. The requests are the same, except that the upload now also names the `compatibility_flags`.

- A new key was refused with 401 for some seconds. New addresses gave 403 for some seconds, once after they were made and once around the takeover.
- The first 401 came about 21 seconds after the takeover. From then on the key got 401 for programs, storage and addresses.
- The program saw it by itself. It kept its address and its storage.
- Changing a setting in the dashboard afterwards worked, and the storage stayed.
- No choice of account was offered.

## The first real run of this version

It needs a person who accepts Cloudflare's terms, about ten minutes, and one look after the hour. These are the marks, written before the run:

1. `make` ends with "Ready", and the program says `waiting`.
2. After the takeover `watch` says that the key is dead, and the program says `taken`, both within three minutes.
3. `~/.handover/small-program.json` holds no key, no link and no account number.
4. `/settings` says "Not handed over yet" before, asks for `OWNER_WORD` after, and opens only for the word that was added in the dashboard.
5. Half an hour after the end the program still answers and says `taken`.

A second run without a takeover would show when Cloudflare really deletes an account nobody took: look at the address every ten minutes after the end. The rule "half an hour after the end" rests on that.
