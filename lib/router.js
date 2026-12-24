// Every route of the relay. Used by the Vercel function (api/index.js, MongoDB) and by the Cloudflare Worker
// (worker/index.js, Durable Object storage): only where the data is kept differs.

import { json, html, baseUrl, CORS, bodyLimitFor, declaredTooLarge, BodyTooLarge } from './util.js';
import { homePage } from './pages.js';
import { protectedResourceMetadata, authorizationServerMetadata, register, authorizeGet, authorizePost, token, authenticate, unauthorized } from './oauth.js';
import { sync, revoke } from './device.js';
import { handleMcp, SERVER_VERSION } from './mcp.js';

/** The relay's own path of a request (Vercel passes the original path in __p). */
export function pathOf(request) {
  const url = new URL(request.url);
  return (url.searchParams.get('__p') || url.pathname).replace(/\/+$/, '') || '/';
}

const tooLarge = (limit) => json({ error: 'request_too_large', error_description: new BodyTooLarge(limit).message }, 413);

/** A request that says it is bigger than its path allows is answered 413 before anything is read. */
export function bodyLimitRefusal(request) {
  const limit = bodyLimitFor(pathOf(request));
  return declaredTooLarge(request, limit) ? tooLarge(limit) : null;
}

/** Answers one request. store: where the relay keeps its data, or null when it is not set up (no database). */
export async function route(request, store) {
  const url = new URL(request.url);
  const path = pathOf(request);
  const method = request.method;

  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') return protectedResourceMetadata(request);
  if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/oauth-authorization-server/mcp' || path === '/.well-known/openid-configuration') {
    return authorizationServerMetadata(request);
  }
  if (path === '/health') return json({ ok: true, version: SERVER_VERSION, database: !!store });

  if (path === '/' && method === 'GET') return html(homePage(baseUrl(request), !!store));
  if (path === '/favicon.ico') return new Response(null, { status: 204 });
  if (!store) return json({ error: 'not_configured', error_description: 'MONGODB_URI is not set on the relay.' }, 503);
  const refusal = bodyLimitRefusal(request);
  if (refusal) return refusal;

  try {
    switch (path) {
      case '/mcp': {
        const device = await authenticate(request, store);
        if (!device) return unauthorized(request);
        return await handleMcp(request, store, device);
      }
      case '/register':
        return method === 'POST' ? await register(request, store) : json({ error: 'method_not_allowed' }, 405);
      case '/authorize':
        if (method === 'GET') return await authorizeGet(request, store, url);
        if (method === 'POST') return await authorizePost(request, store);
        return json({ error: 'method_not_allowed' }, 405);
      case '/token':
        return method === 'POST' ? await token(request, store) : json({ error: 'method_not_allowed' }, 405);
      case '/device/sync':
        return method === 'POST' ? await sync(request, store) : json({ error: 'method_not_allowed' }, 405);
      case '/device/revoke':
        return method === 'POST' ? await revoke(request, store) : json({ error: 'method_not_allowed' }, 405);
      default:
        return json({ error: 'not_found' }, 404);
    }
  } catch (e) {
    if (e instanceof BodyTooLarge) return tooLarge(e.limit);
    console.error(path, e);
    const dbDown = /mongo|server selection|ECONNREFUSED|authentication/i.test(String(e && (e.name + ' ' + e.message)));
    return json({ error: 'server_error', error_description: dbDown ? 'The relay cannot reach its database.' : 'Unexpected error.' }, dbDown ? 503 : 500);
  }
}
