import { createHash, randomBytes } from 'node:crypto';

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const sha256b64url = (s) => createHash('sha256').update(s).digest('base64url');
export const randomToken = (prefix) => prefix + randomBytes(32).toString('base64url');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** App tokens look like "wam_" + 43 characters. */
export const isAppToken = (t) => typeof t === 'string' && /^wam_[A-Za-z0-9_-]{32,100}$/.test(t);

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
  'Access-Control-Max-Age': '86400',
};

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS, ...headers },
  });
}

export function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'",
      'Referrer-Policy': 'no-referrer',
    },
  });
}

export function redirect(location) {
  return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });
}

/** The public address of this relay, e.g. https://wam-mcp-relay.vercel.app (no trailing slash). */
export function baseUrl(request) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const url = new URL(request.url);
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host;
  const proto = request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
  return `${proto.split(',')[0].trim()}://${host.split(',')[0].trim()}`;
}

export function bearer(request) {
  const h = request.headers.get('authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : null;
}

const MAX_BODY = 12 * 1024 * 1024; // a photo or voice note passed on by the app

/** Reads a JSON or form body (at most 12 MB). Returns {} for an empty body; null if it cannot be read. */
export async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  if (!text) return {};
  const type = (request.headers.get('content-type') || '').toLowerCase();
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  try {
    return JSON.parse(text);
  } catch {
    // Some clients send a form body without the header.
    if (/^[\w%.-]+=/.test(text)) return Object.fromEntries(new URLSearchParams(text));
    return null;
  }
}

export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
