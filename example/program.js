// A small program to hand over. Its settings page opens for the new owner, and for nobody else.
import { Handover } from './handover.js';
export { Handover };

const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url), state = await env.HANDOVER.getByName('one').state();
    if (pathname === '/') return Response.json({ hello: 'I am a small program', state });
    if (pathname !== '/settings') return new Response('Not found\n', { status: 404 });
    // "taken" alone lets nobody in: it can be wrong for a moment, and any visitor could be first.
    if (state !== 'taken') return new Response('Not handed over yet.\n', { status: 403 });
    if (!env.OWNER_WORD) return new Response('This program is yours now. In Cloudflare’s dashboard, open it, then Settings, then Variables and Secrets, and add the secret OWNER_WORD: a long random word.\n', { status: 403 });
    // The maker could have put a word in before the takeover. That is why the README tells the new owner to set it anew in any case.
    const given = await sha(request.headers.get('authorization') ?? ''), right = await sha(`Bearer ${env.OWNER_WORD}`);
    if (!crypto.subtle.timingSafeEqual(given, right)) return new Response('Wrong word.\n', { status: 401 });
    return new Response('The settings. Only the owner sees this.\n');
  },
};
