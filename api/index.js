// One function for every route (vercel.json sends all paths here), so it stays warm and starts fast.

import { getStore } from '../lib/store.js';
import { json, html, baseUrl, CORS } from '../lib/util.js';
import { homePage } from '../lib/pages.js';
import { protectedResourceMetadata, authorizationServerMetadata, register, authorizeGet, authorizePost, token, authenticate, unauthorized } from '../lib/oauth.js';
import { sync, revoke } from '../lib/device.js';
import { handleMcp, SERVER_VERSION } from '../lib/mcp.js';

export async function handle(request) {
  const url = new URL(request.url);
  const path = (url.searchParams.get('__p') || url.pathname).replace(/\/+$/, '') || '/';
  const method = request.method;

  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') return protectedResourceMetadata(request);
  if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/oauth-authorization-server/mcp' || path === '/.well-known/openid-configuration') {
    return authorizationServerMetadata(request);
  }
  if (path === '/health') return json({ ok: true, version: SERVER_VERSION, database: !!process.env.MONGODB_URI });

  const store = getStore();
  if (path === '/' && method === 'GET') return html(homePage(baseUrl(request), !!store));
  if (path === '/favicon.ico') return new Response(null, { status: 204 });
  if (!store) return json({ error: 'not_configured', error_description: 'MONGODB_URI is not set on the relay.' }, 503);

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
    console.error(path, e);
    const dbDown = /mongo|server selection|ECONNREFUSED|authentication/i.test(String(e && (e.name + ' ' + e.message)));
    return json({ error: 'server_error', error_description: dbDown ? 'The relay cannot reach its database.' : 'Unexpected error.' }, dbDown ? 503 : 500);
  }
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
export const OPTIONS = handle;
