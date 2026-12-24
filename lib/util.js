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

// How much a request may send, by path: checked from Content-Length before anything is read, and again while the
// body streams in (a client can leave Content-Length out or lie about it).
export const KB = 1024;
export const MB = 1024 * KB;
const BODY_LIMITS = {
  '/device/sync': 12 * MB, // a photo, voice note or document passed on by the app
  '/mcp': 4 * MB,          // a tool call with a small file as base64 (1.5 MB at most per argument)
};
const DEFAULT_BODY_LIMIT = 16 * KB; // /register, /token, /authorize, /device/revoke and anything else

/** The most a request to this path may send, in bytes. */
export const bodyLimitFor = (path) => BODY_LIMITS[path] || DEFAULT_BODY_LIMIT;

/** Thrown when a body is over its limit; the router answers 413. */
export class BodyTooLarge extends Error {
  constructor(limit) {
    super(`The request is too large (${Math.round(limit / KB)} KB at most).`);
    this.status = 413;
    this.limit = limit;
  }
}

/** True when the request says (Content-Length) it is bigger than limit. */
export function declaredTooLarge(request, limit) {
  const len = Number(request.headers.get('content-length'));
  return Number.isFinite(len) && len > limit;
}

/** The body as text, read at most limit bytes (throws BodyTooLarge past that, without reading the rest). */
export async function readText(request, limit) {
  if (declaredTooLarge(request, limit)) throw new BodyTooLarge(limit);
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      reader.cancel().catch(() => {});
      throw new BodyTooLarge(limit);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(bytes);
}

/**
 * Reads a JSON or form body of at most limit bytes (BodyTooLarge past that). Returns {} for an empty body; null if
 * it cannot be read.
 */
export async function readBody(request, limit = DEFAULT_BODY_LIMIT) {
  const text = await readText(request, limit);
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

const encoder = new TextEncoder();

/** Size of a string in UTF-8 bytes. */
export const utf8Bytes = (s) => encoder.encode(s).length;

/** True when a string is more than limit bytes in UTF-8 (encodes it only when the length alone cannot tell). */
export function utf8Over(s, limit) {
  if (s.length > limit) return true;     // every character is at least one byte
  if (s.length * 3 <= limit) return false; // and at most three per UTF-16 unit
  return utf8Bytes(s) > limit;
}

export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
