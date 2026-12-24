// OAuth 2.1 for Claude's custom connectors: Claude registers itself (dynamic client registration), opens the
// /authorize page in the browser, the user pastes the token shown in the app, and Claude gets its own access
// token. Like a WordPress "application password", but Claude never sees the app token itself.
// PKCE (S256) is required. Only Claude's own callback addresses (and localhost) are accepted.

import { json, html, redirect, readBody, sha256, sha256b64url, randomToken, isAppToken, bearer, baseUrl } from './util.js';
import { authorizePage, messagePage } from './pages.js';

const MINUTE = 60 * 1000;
const ACCESS_TTL = 30 * 24 * 60 * MINUTE;   // 30 days
const REFRESH_TTL = 365 * 24 * 60 * MINUTE; // 1 year

export function protectedResourceMetadata(request) {
  const base = baseUrl(request);
  return json({
    resource: `${base}/mcp`,
    authorization_servers: [base],
    bearer_methods_supported: ['header'],
    scopes_supported: ['whatsapp'],
    resource_name: 'WhatsApp Multi Manager',
  });
}

export function authorizationServerMetadata(request) {
  const base = baseUrl(request);
  return json({
    issuer: base,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    registration_endpoint: `${base}/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['whatsapp'],
  });
}

function allowedRedirect(uri) {
  let u;
  try { u = new URL(uri); } catch { return false; }
  if (u.hash) return false;
  const extra = (process.env.ALLOWED_REDIRECT_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const host = u.hostname.toLowerCase();
  if (u.protocol === 'https:') {
    // Only Claude's own callback page (or hosts added on purpose in ALLOWED_REDIRECT_HOSTS).
    if ((host === 'claude.ai' || host === 'claude.com') && u.pathname === '/api/mcp/auth_callback' && !u.port) return true;
    return extra.includes(host);
  }
  // Claude Code and desktop apps receive the code on the local machine.
  return u.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1' || host === '[::1]');
}

// Registration limits: a client is kept for 400 days, so each one must stay small and few can be made.
export const MAX_REDIRECT_URIS = 5;
export const MAX_REDIRECT_URI_LENGTH = 2048;
export const NEW_CLIENTS_PER_HOUR = 20;

export async function register(request, store) {
  const body = await readBody(request);
  if (!body || typeof body !== 'object') return json({ error: 'invalid_client_metadata', error_description: 'JSON body expected' }, 400);
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u) => typeof u === 'string') : [];
  if (uris.length === 0) return json({ error: 'invalid_redirect_uri', error_description: 'redirect_uris is required' }, 400);
  if (uris.length > MAX_REDIRECT_URIS) return json({ error: 'invalid_redirect_uri', error_description: `At most ${MAX_REDIRECT_URIS} redirect_uris` }, 400);
  if (uris.some((u) => u.length > MAX_REDIRECT_URI_LENGTH)) return json({ error: 'invalid_redirect_uri', error_description: `A redirect address is ${MAX_REDIRECT_URI_LENGTH} characters at most` }, 400);
  const bad = uris.find((u) => !allowedRedirect(u));
  if (bad) return json({ error: 'invalid_redirect_uri', error_description: `Redirect address not allowed: ${bad.slice(0, 200)}` }, 400);
  if (!store.allowNew('client', NEW_CLIENTS_PER_HOUR)) {
    return json({ error: 'temporarily_unavailable', error_description: 'Too many clients registered in the last hour. Try again later.' }, 429, { 'Retry-After': '600' });
  }
  const client = {
    _id: 'wamc_' + randomToken('').slice(0, 24),
    name: String(body.client_name || 'MCP client').slice(0, 100),
    redirectUris: uris,
    createdAt: new Date(),
  };
  await store.putClient(client);
  return json({
    client_id: client._id,
    client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    client_name: client.name,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }, 201);
}

/** Checks the parameters of an /authorize request. Returns { error } (shown on the page) or the request. */
async function checkAuthorizeParams(p, store) {
  if (!p.client_id) return { error: 'The request is missing client_id.' };
  const client = await store.getClient(p.client_id);
  if (!client) return { error: 'Unknown client. Remove the connector in Claude and add it again.' };
  if (!p.redirect_uri || !client.redirectUris.includes(p.redirect_uri)) return { error: 'The return address does not match this client.' };
  const back = (error, description) => {
    const u = new URL(p.redirect_uri);
    u.searchParams.set('error', error);
    if (description) u.searchParams.set('error_description', description);
    if (p.state) u.searchParams.set('state', p.state);
    return { redirectTo: u.toString() };
  };
  if (p.response_type !== 'code') return back('unsupported_response_type');
  if (!p.code_challenge || p.code_challenge_method !== 'S256') return back('invalid_request', 'PKCE with S256 is required');
  return { client, back };
}

const PARAMS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];

export async function authorizeGet(request, store, url) {
  const p = Object.fromEntries(PARAMS.map((k) => [k, url.searchParams.get(k) || '']));
  const check = await checkAuthorizeParams(p, store);
  if (check.error) return html(messagePage('Cannot connect', check.error), 400);
  if (check.redirectTo) return redirect(check.redirectTo);
  return html(authorizePage({ params: p, clientName: check.client.name, redirectHost: new URL(p.redirect_uri).host }));
}

export async function authorizePost(request, store) {
  const body = (await readBody(request)) || {};
  const p = Object.fromEntries(PARAMS.map((k) => [k, typeof body[k] === 'string' ? body[k] : '']));
  const check = await checkAuthorizeParams(p, store);
  if (check.error) return html(messagePage('Cannot connect', check.error), 400);
  if (check.redirectTo) return redirect(check.redirectTo);
  if (body.decision === 'deny') return redirect(check.back('access_denied', 'The user cancelled').redirectTo);

  const token = String(body.token || '').trim();
  const page = (error) => html(authorizePage({ params: p, clientName: check.client.name, redirectHost: new URL(p.redirect_uri).host, error }), 400);
  if (!isAppToken(token)) return page('That is not an app token. It starts with "wam_". Copy it from the app: Settings → AI control.');
  const deviceId = sha256(token);
  const device = await store.getDevice(deviceId);
  if (!device) return page('The app has not connected with this token yet. In the app, turn on AI control, wait a few seconds, then try again.');

  const code = randomToken('wamcode_');
  await store.putCode({
    _id: sha256(code),
    clientId: p.client_id,
    redirectUri: p.redirect_uri,
    challenge: p.code_challenge,
    device: deviceId,
    resource: p.resource,
    expireAt: new Date(Date.now() + 10 * MINUTE),
  });
  const u = new URL(p.redirect_uri);
  u.searchParams.set('code', code);
  if (p.state) u.searchParams.set('state', p.state);
  u.searchParams.set('iss', baseUrl(request));
  return redirect(u.toString());
}

async function issueTokens(store, clientId, device) {
  const access = randomToken('wamat_');
  const refresh = randomToken('wamrt_');
  const now = Date.now();
  await store.putGrant({ _id: sha256(access), kind: 'access', clientId, device, expireAt: new Date(now + ACCESS_TTL) });
  await store.putGrant({ _id: sha256(refresh), kind: 'refresh', clientId, device, expireAt: new Date(now + REFRESH_TTL) });
  return json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL / 1000, refresh_token: refresh, scope: 'whatsapp' });
}

const tokenError = (error, description) => json({ error, error_description: description }, 400);

export async function token(request, store) {
  const body = await readBody(request);
  if (!body) return tokenError('invalid_request', 'Body could not be read');
  if (body.grant_type === 'authorization_code') {
    if (!body.code || !body.code_verifier) return tokenError('invalid_request', 'code and code_verifier are required');
    const code = await store.takeCode(sha256(String(body.code)));
    if (!code || code.expireAt < new Date()) return tokenError('invalid_grant', 'The code is invalid or has expired');
    if (body.client_id && body.client_id !== code.clientId) return tokenError('invalid_grant', 'The code was issued to another client');
    if (body.redirect_uri && body.redirect_uri !== code.redirectUri) return tokenError('invalid_grant', 'redirect_uri does not match');
    if (sha256b64url(String(body.code_verifier)) !== code.challenge) return tokenError('invalid_grant', 'PKCE check failed');
    if (!(await store.getDevice(code.device))) return tokenError('invalid_grant', 'The app token was revoked');
    return issueTokens(store, code.clientId, code.device);
  }
  if (body.grant_type === 'refresh_token') {
    if (!body.refresh_token) return tokenError('invalid_request', 'refresh_token is required');
    // Taken out in one step, so a refresh token works only once even with two requests at the same time.
    const grant = await store.takeGrant(sha256(String(body.refresh_token)));
    if (!grant || grant.kind !== 'refresh' || grant.expireAt < new Date()) return tokenError('invalid_grant', 'The refresh token is invalid or has expired');
    if (body.client_id && body.client_id !== grant.clientId) return tokenError('invalid_grant', 'The token was issued to another client');
    if (!(await store.getDevice(grant.device))) return tokenError('invalid_grant', 'The app token was revoked');
    return issueTokens(store, grant.clientId, grant.device);
  }
  return tokenError('unsupported_grant_type', 'Use authorization_code or refresh_token');
}

/**
 * Who is calling the MCP endpoint: an OAuth access token from /token, or the app token itself (for clients
 * that send a fixed "Authorization: Bearer wam_..." header). Returns the device id, or null.
 */
export async function authenticate(request, store) {
  const t = bearer(request);
  if (!t) return null;
  if (isAppToken(t)) {
    const id = sha256(t);
    return (await store.getDevice(id)) ? id : null;
  }
  const grant = await store.getGrant(sha256(t));
  if (!grant || grant.kind !== 'access' || grant.expireAt < new Date()) return null;
  return (await store.getDevice(grant.device)) ? grant.device : null;
}

export function unauthorized(request) {
  const base = baseUrl(request);
  return json(
    { jsonrpc: '2.0', error: { code: -32001, message: 'Authorization required: connect with the token from the app (Settings → AI control).' }, id: null },
    401,
    { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource", scope="whatsapp"` },
  );
}
