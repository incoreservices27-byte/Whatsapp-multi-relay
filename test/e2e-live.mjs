// End-to-end check against a running relay (e.g. `wrangler dev`, or the deployed Worker):
//   BASE=http://127.0.0.1:8787 node test/e2e-live.mjs            first run: app check-in, Claude login, a message
//   BASE=... STATE=/path/state.json node test/e2e-live.mjs again   second run: the same tokens still work
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const STATE = process.env.STATE;
const saved = STATE && existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : null;

const post = (path, body, headers = {}) => fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const form = (path, data) => fetch(BASE + path, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data) });

const appToken = saved?.appToken || 'wam_' + randomBytes(32).toString('base64url');
const sync = async (results = []) => {
  const r = await post('/device/sync', { appVersion: '4.3.0', snapshot: { capabilities: ['privacy_v1'], accounts: [{ name: 'Sales', status: 'connected', self_hash: 'x' }] }, results }, { authorization: 'Bearer ' + appToken });
  assert.equal(r.status, 200, await r.clone().text());
  return r.json();
};
const mcp = (token, msg) => post('/mcp', msg, { authorization: 'Bearer ' + token, accept: 'application/json, text/event-stream' }).then((r) => r.json());

let access = saved?.access;
if (!saved) {
  assert.equal((await sync()).pollSeconds, 15);
  const redirect = 'https://claude.ai/api/mcp/auth_callback';
  const { client_id } = await (await post('/register', { client_name: 'Claude', redirect_uris: [redirect] })).json();
  const verifier = randomBytes(32).toString('base64url');
  const params = { response_type: 'code', client_id, redirect_uri: redirect, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 's' };
  const page = await fetch(BASE + '/authorize?' + new URLSearchParams(params));
  assert.match(await page.text(), /Connect WhatsApp Multi Manager/);
  const r = await form('/authorize', { ...params, token: appToken, decision: 'allow' });
  assert.equal(r.status, 302);
  const code = new URL(r.headers.get('location')).searchParams.get('code');
  const tok = await (await form('/token', { grant_type: 'authorization_code', code, code_verifier: verifier, client_id, redirect_uri: redirect })).json();
  access = tok.access_token;
  assert.match(access, /^wamat_/);
}

await sync();
const init = await mcp(access, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
assert.equal(init.result.serverInfo.name, 'whatsapp-multi-manager');
const status = JSON.parse((await mcp(access, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_status', arguments: {} } })).result.content[0].text);
assert.equal(status.app_online, true);
assert.deepEqual(status.accounts.map((a) => a.name), ['Sales']);

// A message: Claude asks, the "app" picks it up and answers.
const started = Date.now();
const pending = mcp(access, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'send_message', arguments: { account: 'Sales', phone: '923001234567', text: 'Hi ' + started } } });
let got;
for (let i = 0; i < 40 && !got?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 150)); got = await sync(); }
assert.equal(got.commands[0].tool, 'send_message');
assert.equal(got.pollSeconds, 2);
await sync([{ id: got.commands[0].id, ok: true, result: { sent: true, account_hash: 'x' } }]);
const answer = await pending;
assert.equal(JSON.parse(answer.result.content[0].text).sent, true);
console.log(`ok: ${saved ? 'after restart, ' : ''}check-in, Claude login, status and a message round trip (${Date.now() - started} ms)`);
if (STATE && !saved) writeFileSync(STATE, JSON.stringify({ appToken, access }));
