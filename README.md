# Cloudflare Worker handover

**Put a program into a new Cloudflare account, let your customer take it over, and see that your own key is dead.**

You build a Worker for somebody. It should run in their Cloudflare account, not in yours, and afterwards you should have no way in. Cloudflare has what it takes: [temporary accounts](https://developers.cloudflare.com/workers/platform/claim-deployments/) that a person can claim within an hour. Several tools deploy that way (see below). This kit is about what comes after: **noticing the takeover, from outside and from inside the program, and checking that your key no longer works.**

This is no product of Cloudflare.

**This version has only met an imitation of Cloudflare.** Its forerunner did two real takeovers in December 2026; [TESTING.md](TESTING.md) says what was seen then. It has never carried a customer's program.

## See it

You need [Node.js](https://nodejs.org) 24 or newer. No Cloudflare account, and nothing is asked of Cloudflare:

```bash
npm ci
```

```bash
npm start
```

That is a whole handover on your computer in about a minute. The program runs in Cloudflare's own local runtime. [The output](results/demo.txt) ends like this:

```text
  your key, see the programs: 401, 401, 401, 401, 401
  your key, see the storage: 401, 401, 401, 401, 401
  your key, see the addresses: 401, 401, 401, 401, 401
YOUR KEY IS DEAD, and the program still answers and says "taken": it was taken over.
```

## Use it

**These steps make a real account at Cloudflare.** A person has to read and accept Cloudflare's [terms](https://www.cloudflare.com/terms/) and [privacy policy](https://www.cloudflare.com/privacypolicy/) first. Without `--terms-accepted` nothing is asked of Cloudflare. Cloudflare's page asks that the user accepts them, and that is also the person who takes the account over: send your customer both addresses before you begin.

| Step | What it does |
|---|---|
| `node src/cli.mjs make example/settings.json --terms-accepted` | Makes the account, puts the program in, and waits until it answers well three times in a row. If it stops halfway: `go-on` with the same file |
| `node src/cli.mjs watch small-program` | Leave it running. It looks every ten seconds |
| `node src/cli.mjs open small-program` | Opens the takeover page here, or |
| `node src/cli.mjs link small-program --to link.txt` | writes the link into a new file that only you can read, for your customer |

Your customer signs in to Cloudflare and confirms, **at least four minutes before the hour is over**: `make` names the time. Later the kit can't tell a takeover from the end of the key. Then `watch` asks fifteen times over a minute whether your key still works, says what it found, and removes key and link from your computer.

`check` does that once, now. `forget --sure` removes key and link by hand. A link that you had written into a file stays there; the kit names the file, and you delete it.

`open` hands your browser a small page that leads to the link and removes that page after 15 seconds, or when you stop it, so that the link doesn't stand in this computer's list of running programs. If your browser can't read it, use `link`.

**Then your customer should do two things:** set the secret `OWNER_WORD` (or whatever your program uses) anew, even if there is one already, because you could have put one in before. And look through the account for programs, storage and secrets they don't know.

### The settings of your program

```json
{
  "name": "small-program",
  "files": ["program.js"],
  "compatibilityDate": "2026-12-08",
  "answersAt": "/",
  "watchesInside": true
}
```

`files` are JavaScript modules, the main one first. `answersAt` is a path that answers with 200. You can add `bindings`, written as Cloudflare's upload API takes them, `classes`, the names of your own Durable Objects, and `compatibilityFlags`. Once the program is in, `go-on` can't change the classes any more. With `watchesInside` the day has to be 2024-04-03 or later.

## What "your key is dead" means

- **Dead:** all fifteen questions, over a minute, got 401, more than two minutes before the key's end, and the program still answers.
- **It proves nothing:** the key is refused, but its time is up. Then every key is refused, taken over or not. The kit says so and never calls it dead.
- **It still works:** at least one question of the last round was answered.
- **Not clear:** any 403, 5xx or silence. A 403 comes for some seconds with new addresses.
- The time is Cloudflare's own, from its answers, if your clock is behind. If your clock is more than a minute off, `make` stops before an account is made.

A fault at Cloudflare that answers 401 to every question for more than a minute would look the same. Then the kit removes key and link too early. If your customer doesn't have the link yet, make a new one; the old account goes by itself.

**It is no proof that nobody else has a way in.** The code is yours. Whatever you put into it stays in it, and your customer has only your word for that.

## Noticing it inside the program

With `"watchesInside": true` the program can ask whether it was taken over:

```js
import { Handover } from './handover.js';
export { Handover };
// new, waiting or taken
const state = await env.HANDOVER.getByName('one').state();
```

It says `taken` after three 401 in a row (any other answer begins the count again), at least five seconds apart, and never near the end of the hour. If nobody visits in time, it learns it later: from half an hour after the end, three refusals are enough. **That rests on an assumption.** Cloudflare's page says that it deletes an account nobody took, but not when. If it takes longer than half an hour, a program nobody took says `taken`.

It asks only when somebody visits, at most every five seconds. That visitor waits for the answer, a second at the most.

**1. For this the program holds your key, as a secret, until the takeover.** That departs from Cloudflare's advice, which is to keep the key in your backend and make all calls from there. Until the takeover, a hole in your program is a hole into that account: whoever gets the key can change the program and read its storage. They can't take the account over with it; the link never goes into the program. Without `watchesInside` the program gets nothing, and `watch` works all the same.

**2. Never let anybody in because of `taken` alone.** It says that your key was refused, not who is visiting. If Cloudflare answers 401 by mistake for ten seconds, the program says `taken` although it still belongs to nobody. It takes that back when somebody visits, the key works again and the hour isn't over. Otherwise it stays. Either way a page "the first visitor sets the password" would have been open. The [example](example/program.js) does it another way: after `taken` its settings page only says what to do, and opens for a secret word that the owner adds in Cloudflare's dashboard.

## What you should know before

- **After the takeover you can't update the program.** For that your customer has to let you in again, for example through [Cloudflare's OAuth](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/).
- **Which account it lands in is not certain.** Cloudflare's page speaks of owning the temporary account. In our two tries it most likely became a new account in the person's login, and no choice was offered.
- **Whoever has the link owns the account.** Anybody it reaches can take it over before your customer.
- **A step that hangs** makes the others wait, up to 40 seconds. Then they say which file to delete.
- **One computer.** The kit's folder may not be shared between computers or containers: two steps would no longer see each other.
- **Until the end the key stands in a file:** `~/.handover/<name>.json`, readable only for you (on Windows the kit can't make sure of that, and there it may not start at all, because it needs symbolic links). `watch` and every other step remove it after the end, but only if they run. If you stop `watch`, use `forget --sure`: Cloudflare asks to delete key and link by their end at the latest.
- **Anybody can see the state** if your program shows it, as the example does.
- Cloudflare limits how many temporary accounts can be made and which products work in them.

## Others who do this

- [Wrangler](https://developers.cloudflare.com/workers/wrangler/) with `deploy --temporary` is enough if you only want to deploy and hand over the link.
- [cfdrop](https://github.com/oablab/cfdrop) puts files online that way, and [up](https://github.com/acoyfellow/up) does it for programs, with a way to go on through Wrangler afterwards.
- [amply.stream](https://github.com/besethda/amply.stream) has a script that looks after the claim whether the temporary key is refused. It asks once and doesn't look at the key's end.

We saw no other that notices the takeover inside the program. We looked in December 2026, not everywhere.

## More

[TESTING.md](TESTING.md) says what was tried. [SECURITY.md](SECURITY.md) says how to report a fault. Copyright 2026 Akshat Gada. Licence: [Apache 2.0](LICENSE). The kit itself uses no package; the tests use [Miniflare](https://github.com/cloudflare/workers-sdk/tree/main/packages/miniflare), Cloudflare's local runtime.
