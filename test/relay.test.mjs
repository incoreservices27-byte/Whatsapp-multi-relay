// End-to-end test of the relay with an in-memory store: the app checks in, Claude registers, the user pastes
// the token, Claude gets a token, lists tools and sends a message that a fake app executes.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { setStoreForTests, memoryStore, mongoStore } from '../lib/store.js';
import { handle } from '../api/index.js';

process.env.MONGODB_URI = 'memory'; // only checked for presence by /health
// Set TEST_MONGODB_URI to run the same test against a real MongoDB.
// TEST_STORE=persisted runs the same test on the Cloudflare storage (lib/persisted-store.js) over SQLite.
const { PersistedStore } = await import('../lib/persisted-store.js');
const { sqliteForTests } = await import('./sqlite-adapter.mjs');
const store = process.env.TEST_MONGODB_URI ? mongoStore(process.env.TEST_MONGODB_URI, 'wam_relay_test_' + Date.now())
  : process.env.TEST_STORE === 'persisted' ? new PersistedStore(sqliteForTests()) : memoryStore();
after(async () => { if (store.client) { await store.db?.dropDatabase().catch(() => {}); await store.client.close(); } });
setStoreForTests(store);

const BASE = 'https://relay.test';
const call = (path, { method = 'GET', headers = {}, body, form } = {}) => {
  const h = { ...headers };
  let payload;
  if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
  else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  // Vercel passes the original path in __p (see vercel.json).
  const [p, q] = path.split('?');
  const url = `${BASE}/api/index?__p=${encodeURIComponent(p)}${q ? '&' + q : ''}`;
  return handle(new Request(url, { method, headers: h, body: payload }));
};

const appToken = 'wam_' + randomBytes(32).toString('base64url');
const appAuth = { authorization: `Bearer ${appToken}` };

// A fake app: checks in, runs commands, reports results.
async function appSync(results = [], snapshot = {}) {
  const r = await call('/device/sync', {
    method: 'POST', headers: appAuth,
    body: { appVersion: '3.0.0', snapshot: { accounts: [{ name: 'Sales', status: 'ready', unread: 2 }], ...snapshot }, results },
  });
  assert.equal(r.status, 200);
  return r.json();
}

let accessToken;

test('metadata and 401 challenge', async () => {
  const prm = await (await call('/.well-known/oauth-protected-resource')).json();
  assert.equal(prm.resource, `${BASE}/mcp`);
  const asm = await (await call('/.well-known/oauth-authorization-server')).json();
  assert.equal(asm.token_endpoint, `${BASE}/token`);
  assert.deepEqual(asm.code_challenge_methods_supported, ['S256']);
  const r = await call('/mcp', { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'initialize' } });
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), /resource_metadata="https:\/\/relay\.test\/\.well-known\/oauth-protected-resource"/);
});

test('app checks in; OAuth flow with pasted token', async () => {
  const first = await appSync();
  assert.deepEqual(first.commands, []);
  assert.equal(first.pollSeconds, 15);

  // Bad redirect address is refused.
  let r = await call('/register', { method: 'POST', body: { redirect_uris: ['https://evil.example/cb'] } });
  assert.equal(r.status, 400);

  const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
  r = await call('/register', { method: 'POST', body: { client_name: 'Claude', redirect_uris: [redirectUri] } });
  assert.equal(r.status, 201);
  const { client_id } = await r.json();

  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const params = { response_type: 'code', client_id, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'whatsapp', resource: `${BASE}/mcp` };

  r = await call('/authorize?' + new URLSearchParams(params));
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Connect WhatsApp Multi Manager/);

  // Wrong token: page again with an error.
  r = await call('/authorize', { method: 'POST', form: { ...params, token: 'wam_' + 'x'.repeat(43), decision: 'allow' } });
  assert.equal(r.status, 400);
  assert.match(await r.text(), /has not connected/);

  // Cancel: back to Claude with access_denied.
  r = await call('/authorize', { method: 'POST', form: { ...params, decision: 'deny' } });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /error=access_denied/);

  r = await call('/authorize', { method: 'POST', form: { ...params, token: appToken, decision: 'allow' } });
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('location'));
  assert.equal(loc.origin + loc.pathname, redirectUri);
  assert.equal(loc.searchParams.get('state'), 'xyz');
  const code = loc.searchParams.get('code');

  // Wrong verifier fails (and uses up the code).
  r = await call('/token', { method: 'POST', form: { grant_type: 'authorization_code', code, code_verifier: 'nope', client_id, redirect_uri: redirectUri } });
  assert.equal(r.status, 400);

  // Get a fresh code and exchange it properly.
  r = await call('/authorize', { method: 'POST', form: { ...params, token: appToken, decision: 'allow' } });
  const code2 = new URL(r.headers.get('location')).searchParams.get('code');
  r = await call('/token', { method: 'POST', form: { grant_type: 'authorization_code', code: code2, code_verifier: verifier, client_id, redirect_uri: redirectUri } });
  assert.equal(r.status, 200);
  const tokens = await r.json();
  assert.match(tokens.access_token, /^wamat_/);
  // Code cannot be used twice.
  r = await call('/token', { method: 'POST', form: { grant_type: 'authorization_code', code: code2, code_verifier: verifier, client_id } });
  assert.equal(r.status, 400);

  // Refresh rotates.
  r = await call('/token', { method: 'POST', form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id } });
  assert.equal(r.status, 200);
  const refreshed = await r.json();
  r = await call('/token', { method: 'POST', form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id } });
  assert.equal(r.status, 400);
  accessToken = refreshed.access_token;
});

const mcp = (msg, token = accessToken) => call('/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' }, body: msg });

test('MCP initialize, tools/list, get_status', async () => {
  let r = await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  const init = await r.json();
  assert.equal(init.result.protocolVersion, '2025-06-18');
  r = await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(r.status, 202);
  const list = await (await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  assert.deepEqual(list.result.tools.map((t) => t.name), ['get_status', 'list_chats', 'read_chat', 'send_message', 'check_unanswered', 'get_result']);
  const st = await (await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_status', arguments: {} } })).json();
  const status = JSON.parse(st.result.content[0].text);
  assert.equal(status.app_online, true);
  assert.equal(status.accounts[0].name, 'Sales');

  // The app token itself also works as a fixed Bearer header.
  const r2 = await mcp({ jsonrpc: '2.0', id: 4, method: 'ping' }, appToken);
  assert.equal(r2.status, 200);
});

test('send_message goes through the app and comes back', async () => {
  // Validation happens at the relay.
  let res = await (await mcp({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'send_message', arguments: { text: 'hi' } } })).json();
  assert.equal(res.result.isError, true);

  const pending = mcp({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'send_message', arguments: { account: 'Sales', phone: '923001234567', text: 'Hello\nthere' } } });
  // Claude is active now, so the app is told to poll fast; it picks the command up.
  let got;
  for (let i = 0; i < 20 && !got?.commands.length; i++) {
    await new Promise((r) => setTimeout(r, 100));
    got = await appSync();
  }
  assert.equal(got.commands.length, 1);
  assert.equal(got.pollSeconds, 2);
  const cmd = got.commands[0];
  assert.equal(cmd.tool, 'send_message');
  assert.equal(cmd.args.phone, '923001234567');
  await appSync([{ id: cmd.id, ok: true, result: { ok: true, sent: true, to: '+923001234567' } }]);
  res = await (await pending).json();
  assert.equal(res.result.isError, undefined);
  assert.equal(JSON.parse(res.result.content[0].text).sent, true);

  // An error from the app is reported as a tool error.
  const p2 = mcp({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'read_chat', arguments: { chat: 'Nobody' } } });
  let c2;
  for (let i = 0; i < 20 && !c2?.commands.length; i++) { await new Promise((r) => setTimeout(r, 100)); c2 = await appSync(); }
  await appSync([{ id: c2.commands[0].id, ok: false, error: 'No chat named "Nobody".' }]);
  res = await (await p2).json();
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /Nobody/);
});

test('a retried send is not sent twice; a busy app gets no new commands', async () => {
  const args = { account: 'Sales', phone: '+92 300 1234567', text: 'Same message' };
  const first = mcp({ jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'send_message', arguments: args } });
  let got;
  for (let i = 0; i < 20 && !got?.commands.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await appSync(); }
  assert.equal(got.commands.length, 1);
  assert.equal(got.commands[0].deadlineSeconds, 180);
  // While the app is busy (accept: 0) a retry joins the first command instead of queuing a second send.
  const retry = mcp({ jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'send_message', arguments: { ...args, phone: '923001234567' } } });
  await new Promise((r) => setTimeout(r, 300));
  const busy = await (await call('/device/sync', { method: 'POST', headers: appAuth, body: { accept: 0 } })).json();
  assert.equal(busy.commands.length, 0);
  await appSync([{ id: got.commands[0].id, ok: true, result: { sent: true } }]);
  const [r1, r2] = await Promise.all([first, retry].map(async (p) => (await p).json()));
  assert.equal(JSON.parse(r1.result.content[0].text).sent, true);
  assert.equal(JSON.parse(r2.result.content.at(-1).text).sent, true);
  // Done already: answered at once with a note, and nothing new is queued.
  const again = await (await mcp({ jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name: 'send_message', arguments: args } })).json();
  assert.match(again.result.content[0].text, /NOT done again/);
  assert.equal((await appSync()).commands.length, 0);
});

test('an older app is offered only the tools it knows; a v4 app gets react/edit/delete too', async () => {
  // The fake app has not reported the new capabilities, so the new tools stay hidden.
  let list = await (await mcp({ jsonrpc: '2.0', id: 30, method: 'tools/list' })).json();
  assert.deepEqual(list.result.tools.map((t) => t.name), ['get_status', 'list_chats', 'read_chat', 'send_message', 'check_unanswered', 'get_result']);
  // Calling one anyway is refused at the relay, so nothing is queued for the PC.
  let res = await (await mcp({ jsonrpc: '2.0', id: 31, method: 'tools/call', params: { name: 'delete_message', arguments: { chat: 'Ali', message_id: 'false_923@c.us_X' } } })).json();
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /older version/);
  assert.equal((await appSync()).commands.length, 0);

  // A v4 app says what it can do.
  const caps = ['message_react', 'message_edit', 'message_delete'];
  await appSync([], { capabilities: caps });
  list = await (await mcp({ jsonrpc: '2.0', id: 32, method: 'tools/list' })).json();
  assert.deepEqual(list.result.tools.map((t) => t.name), ['get_status', 'list_chats', 'read_chat', 'send_message', 'react_to_message', 'edit_message', 'delete_message', 'check_unanswered', 'get_result']);
  // The relay's own capability hint is not sent to Claude.
  assert.equal(list.result.tools.some((t) => 'requires' in t), false);

  // Arguments are checked at the relay before anything reaches the PC.
  res = await (await mcp({ jsonrpc: '2.0', id: 33, method: 'tools/call', params: { name: 'delete_message', arguments: { chat: 'Ali', message_id: 'false_923@c.us_X', for_everyone: 'yes' } } })).json();
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /true or false/);
  res = await (await mcp({ jsonrpc: '2.0', id: 34, method: 'tools/call', params: { name: 'edit_message', arguments: { chat: 'Ali', message_id: 'false_923@c.us_X', text: 'hi', extra: 1 } } })).json();
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /Unknown argument/);

  // A reaction goes through the app like any other command.
  const pending = mcp({ jsonrpc: '2.0', id: 35, method: 'tools/call', params: { name: 'react_to_message', arguments: { account: 'Sales', chat: 'Ali', message_id: 'false_923@c.us_X', emoji: '👍' } } });
  let got;
  for (let i = 0; i < 20 && !got?.commands.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await appSync([], { capabilities: caps }); }
  assert.equal(got.commands.length, 1);
  assert.equal(got.commands[0].tool, 'react_to_message');
  assert.equal(got.commands[0].args.message_id, 'false_923@c.us_X');
  await appSync([{ id: got.commands[0].id, ok: true, result: { ok: true, chat_id: 'Ali', message_id: 'false_923@c.us_X', emoji: '👍', confirmed: true } }], { capabilities: caps });
  res = await (await pending).json();
  assert.equal(res.result.isError, undefined);
  assert.equal(JSON.parse(res.result.content[0].text).emoji, '👍');
  // The same reaction again is joined to the first one, not sent twice.
  res = await (await mcp({ jsonrpc: '2.0', id: 36, method: 'tools/call', params: { name: 'react_to_message', arguments: { account: 'Sales', chat: 'Ali', message_id: 'false_923@c.us_X', emoji: '👍' } } })).json();
  assert.match(res.result.content[0].text, /NOT done again/);
});

test('only Claude callback addresses are accepted', async () => {
  for (const uri of ['https://evil.claude.ai/api/mcp/auth_callback', 'https://claude.ai/other', 'http://claude.ai/api/mcp/auth_callback']) {
    const r = await call('/register', { method: 'POST', body: { redirect_uris: [uri] } });
    assert.equal(r.status, 400, uri);
  }
  for (const uri of ['https://claude.com/api/mcp/auth_callback', 'http://localhost:33418/callback']) {
    const r = await call('/register', { method: 'POST', body: { redirect_uris: [uri] } });
    assert.equal(r.status, 201, uri);
  }
});

test('hidden numbers: never shown, refused, and scrubbed from results', async () => {
  const { selfHash } = await import('../lib/privacy.js');
  process.env.PRIVATE_NUMBERS = '+92 300 1111111';
  try {
    const sync = (snapshot, results = []) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.1.0', snapshot, results } }).then((r) => r.json());
    // An old app (no privacy capability): no numbers at all while numbers are hidden.
    let s = await sync({ accounts: [{ name: 'Sales', status: 'connected' }] });
    assert.equal(s.privateHashes.length, 1);
    let st = JSON.parse((await (await mcp({ jsonrpc: '2.0', id: 30, method: 'tools/call', params: { name: 'get_status', arguments: {} } })).json()).result.content[0].text);
    assert.deepEqual(st.accounts, []);
    let res = await (await mcp({ jsonrpc: '2.0', id: 31, method: 'tools/call', params: { name: 'list_chats', arguments: { account: 'Sales' } } })).json();
    assert.match(res.result.content[0].text, /Update WhatsApp Multi Manager/);

    // A current app: the hidden number and a number whose own phone is unknown are left out; fingerprints are not shown.
    await sync({
      capabilities: ['privacy_v1'],
      report: { sender_account: 'Private' },
      accounts: [
        { name: 'Sales', status: 'connected', self_hash: selfHash('923002222222') },
        { name: 'Private', status: 'connected', self_hash: selfHash('923001111111') },
        { name: 'Loading one', status: 'loading', self_hash: null },
      ],
    });
    const raw = (await (await mcp({ jsonrpc: '2.0', id: 32, method: 'tools/call', params: { name: 'get_status', arguments: {} } })).json()).result.content[0].text;
    st = JSON.parse(raw);
    assert.deepEqual(st.accounts.map((a) => a.name), ['Sales']);
    assert.equal(st.report.sender_account, null);
    assert.doesNotMatch(raw, /self_hash|Private/);

    // Naming the hidden account: refused exactly like an account that does not exist; nothing is queued.
    res = await (await mcp({ jsonrpc: '2.0', id: 33, method: 'tools/call', params: { name: 'read_chat', arguments: { account: 'private', phone: '923009999999' } } })).json();
    assert.equal(res.result.isError, true);
    assert.equal(res.result.content[0].text, 'No account named "private".');
    assert.equal((await sync({ capabilities: ['privacy_v1'] })).commands.length, 0);

    // A result the app tags with a hidden number's fingerprint never reaches Claude.
    const pending = mcp({ jsonrpc: '2.0', id: 34, method: 'tools/call', params: { name: 'list_chats', arguments: {} } });
    let got;
    for (let i = 0; i < 20 && !got?.commands.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync({ capabilities: ['privacy_v1'] }); }
    await sync({ capabilities: ['privacy_v1'] }, [{ id: got.commands[0].id, ok: true, result: { account: 'Private', account_hash: selfHash('923001111111'), chats: [{ chat: 'secret' }] } }]);
    res = await (await pending).json();
    assert.equal(res.result.isError, true);
    assert.doesNotMatch(JSON.stringify(res), /secret/);

    // check_unanswered: hidden numbers' chats are removed, and the report text with them.
    const p2 = mcp({ jsonrpc: '2.0', id: 35, method: 'tools/call', params: { name: 'check_unanswered', arguments: {} } });
    got = null;
    for (let i = 0; i < 20 && !got?.commands.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync({ capabilities: ['privacy_v1'] }); }
    await sync({ capabilities: ['privacy_v1'] }, [{ id: got.commands[0].id, ok: true, result: {
      waiting_on_us: [{ account: 'Sales', account_hash: selfHash('923002222222'), chat: 'Ali' }, { account: 'Private', account_hash: selfHash('923001111111'), chat: 'secret' }],
      waiting_on_them: [], accounts: [], report_text: 'Ali, secret', report_text_private_safe: true,
    } }]);
    const out = JSON.parse((await (await p2).json()).result.content[0].text);
    assert.deepEqual(out.waiting_on_us.map((c) => c.chat), ['Ali']);
    assert.equal(out.report_text, undefined);
    assert.equal(out.waiting_on_us[0].account_hash, undefined);
  } finally {
    delete process.env.PRIVATE_NUMBERS;
  }
});

test('media: photos shown, voice notes transcribed, spoken text sent as audio', async () => {
  const sync = (results = []) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.3.0', snapshot: { capabilities: ['privacy_v1', 'media_v1'], accounts: [{ name: 'Sales', status: 'connected', self_hash: 'x' }] }, results } }).then((r) => r.json());
  const run = async (name, args, answer) => {
    const pending = mcp({ jsonrpc: '2.0', id: 50, method: 'tools/call', params: { name, arguments: args } });
    let got;
    for (let i = 0; i < 30 && !got?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync(); }
    const cmd = got.commands[0];
    await sync([{ id: cmd.id, ok: true, result: answer(cmd) }]);
    return { cmd, res: (await (await pending).json()).result };
  };
  // Stand-in for Cloudflare Workers AI.
  globalThis.__wamAi = { run: async (model, input) => (model.includes('whisper') ? { text: 'Assalam o alaikum, price kya hai?', transcription_info: { language: 'ur' } } : { audio: Buffer.from('mp3:' + input.prompt).toString('base64') }) };
  try {
    await sync();
    const list = await (await mcp({ jsonrpc: '2.0', id: 49, method: 'tools/list' })).json();
    assert.ok(list.result.tools.some((t) => t.name === 'get_media') && list.result.tools.some((t) => t.name === 'send_voice'));

    // A photo: Claude gets the image itself.
    let { res } = await run('get_media', { chat: 'Ali', message_id: 'false_1@c.us_A' }, () => ({ ok: true, kind: 'image', type: 'image', mimetype: 'image/jpeg', size: 1000, data: '/9j/AAAA', caption: 'menu', account_hash: 'x' }));
    assert.equal(res.content[1].type, 'image');
    assert.equal(res.content[1].mimeType, 'image/jpeg');
    assert.match(res.content[0].text, /menu/);

    // A voice note: Claude gets the words.
    ({ res } = await run('get_media', { chat: 'Ali', message_id: 'false_1@c.us_B' }, () => ({ ok: true, kind: 'voice', type: 'ptt', mimetype: 'audio/ogg; codecs=opus', size: 9000, seconds: 4, data: 'T2dnUw==', account_hash: 'x' })));
    const voice = JSON.parse(res.content[0].text);
    assert.equal(voice.transcript, 'Assalam o alaikum, price kya hai?');
    assert.equal(voice.language, 'ur');

    // Spoken text: the relay makes the audio, the app sends it as a file.
    let sent;
    ({ res, cmd: sent } = await run('send_voice', { phone: '923001234567', text: 'Your order is ready' }, () => ({ sent: true, sent_as: 'audio file', account_hash: 'x' })));
    assert.equal(sent.tool, 'send_media');
    assert.equal(sent.args.mimetype, 'audio/mpeg');
    assert.equal(Buffer.from(sent.args.data, 'base64').toString(), 'mp3:Your order is ready');
    assert.equal(JSON.parse(res.content[0].text).sent, true);

    // send_media checks: exactly one of url/data, https only.
    res = (await (await mcp({ jsonrpc: '2.0', id: 51, method: 'tools/call', params: { name: 'send_media', arguments: { phone: '923001234567', url: 'http://example.com/a.jpg' } } })).json()).result;
    assert.equal(res.isError, true);
  } finally {
    delete globalThis.__wamAi;
  }
});

test('facebook: tools offered with facebook_v1, screenshots shown, writes deduped, bad photo refused', async () => {
  const accounts = [{ name: 'Sales', platform: 'whatsapp', status: 'connected', self_hash: 'x' }, { name: 'Page Admin', platform: 'facebook', status: 'connected', self_hash: 'fb:fb_1' }];
  const sync = (results = [], caps = ['privacy_v1', 'media_v1', 'facebook_v1']) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.4.0', snapshot: { capabilities: caps, accounts }, results } }).then((r) => r.json());
  const run = async (name, args, answer) => {
    const pending = mcp({ jsonrpc: '2.0', id: 60, method: 'tools/call', params: { name, arguments: args } });
    let got;
    for (let i = 0; i < 30 && !got?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync(); }
    const cmd = got.commands[0];
    await sync([{ id: cmd.id, ok: true, result: answer(cmd) }]);
    return { cmd, res: (await (await pending).json()).result };
  };
  const names = async () => (await (await mcp({ jsonrpc: '2.0', id: 61, method: 'tools/list' })).json()).result.tools.map((t) => t.name);

  // An app without Facebook support is not offered the fb_ tools, and cannot call them.
  await sync([], ['privacy_v1', 'media_v1']);
  assert.ok(!(await names()).some((n) => n.startsWith('fb_')));
  let res = (await (await mcp({ jsonrpc: '2.0', id: 62, method: 'tools/call', params: { name: 'fb_look', arguments: {} } })).json());
  assert.ok(res.error || res.result?.isError);

  await sync();
  const offered = await names();
  for (const n of ['fb_look', 'fb_click', 'fb_type', 'fb_send_message', 'fb_create_post', 'fb_comment', 'fb_react', 'fb_search', 'fb_switch_profile']) assert.ok(offered.includes(n), n);

  // get_status shows which account is Facebook.
  const st = JSON.parse((await (await mcp({ jsonrpc: '2.0', id: 63, method: 'tools/call', params: { name: 'get_status', arguments: {} } })).json()).result.content[0].text);
  assert.equal(st.accounts.find((a) => a.name === 'Page Admin').platform, 'facebook');

  // fb_look with a screenshot: Claude sees the picture.
  let cmd;
  ({ res, cmd } = await run('fb_look', { account: 'Page Admin', screenshot: true }, () => ({ url: 'https://www.facebook.com/', title: 'Facebook', elements: [{ n: 1, role: 'button', label: 'Like' }], image_base64: '/9j/AAAA', image_mime: 'image/jpeg', account_hash: 'fb:fb_1' })));
  assert.equal(cmd.tool, 'fb_look');
  assert.equal(res.content[1].type, 'image');
  assert.equal(JSON.parse(res.content[0].text).elements[0].label, 'Like');
  assert.ok(!res.content[0].text.includes('image_base64'));

  // A Messenger message: done once; the same call again is not sent twice.
  ({ res } = await run('fb_send_message', { account: 'Page Admin', chat: 'Ali Khan', text: 'Hello' }, () => ({ sent: true, confirmed: true, account_hash: 'fb:fb_1' })));
  assert.equal(JSON.parse(res.content[0].text).sent, true);
  res = (await (await mcp({ jsonrpc: '2.0', id: 64, method: 'tools/call', params: { name: 'fb_send_message', arguments: { account: 'Page Admin', chat: 'Ali Khan', text: 'Hello' } } })).json()).result;
  assert.match(res.content[0].text, /already done/);

  // Checks before anything reaches the PC.
  res = (await (await mcp({ jsonrpc: '2.0', id: 65, method: 'tools/call', params: { name: 'fb_create_post', arguments: { text: 'x', photo_url: 'http://example.com/a.jpg' } } })).json()).result;
  assert.equal(res.isError, true);
  res = (await (await mcp({ jsonrpc: '2.0', id: 66, method: 'tools/call', params: { name: 'fb_create_post', arguments: {} } })).json()).result;
  assert.equal(res.isError, true);
  res = (await (await mcp({ jsonrpc: '2.0', id: 67, method: 'tools/call', params: { name: 'fb_react', arguments: { post_url: 'https://www.facebook.com/x/posts/1', reaction: 'dislike' } } })).json()).result;
  assert.equal(res.isError, true);
});

test('instagram: tools offered with instagram_v1, post needs a photo, comments deduped, likes not, screenshots shown', async () => {
  const accounts = [{ name: 'Sales', platform: 'whatsapp', status: 'connected', self_hash: 'x' }, { name: 'Insta Shop', platform: 'instagram', status: 'connected', self_hash: 'instagram:ig_1' }];
  const sync = (results = [], caps = ['privacy_v1', 'media_v1', 'facebook_v1', 'instagram_v1']) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.5.0', snapshot: { capabilities: caps, accounts }, results } }).then((r) => r.json());
  const run = async (name, args, answer) => {
    const pending = mcp({ jsonrpc: '2.0', id: 70, method: 'tools/call', params: { name, arguments: args } });
    let got;
    for (let i = 0; i < 30 && !got?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync(); }
    const cmd = got.commands[0];
    await sync([{ id: cmd.id, ok: true, result: answer(cmd) }]);
    return { cmd, res: (await (await pending).json()).result };
  };
  const names = async () => (await (await mcp({ jsonrpc: '2.0', id: 71, method: 'tools/list' })).json()).result.tools.map((t) => t.name);
  const call1 = async (name, args) => (await (await mcp({ jsonrpc: '2.0', id: 72, method: 'tools/call', params: { name, arguments: args } })).json()).result;

  await sync([], ['privacy_v1', 'media_v1', 'facebook_v1']);
  let offered = await names();
  assert.ok(offered.includes('fb_look') && !offered.some((n) => n.startsWith('ig_')));

  await sync();
  offered = await names();
  for (const n of ['ig_look', 'ig_click', 'ig_list_chats', 'ig_send_message', 'ig_feed', 'ig_profile', 'ig_read_post', 'ig_create_post', 'ig_comment',
    'ig_like', 'ig_save_post', 'ig_follow', 'ig_search', 'ig_notifications', 'ig_follow_requests', 'ig_respond_follow_request', 'ig_stories', 'ig_switch_account']) assert.ok(offered.includes(n), n);

  // A post needs a photo; http links are refused.
  assert.equal((await call1('ig_create_post', { text: 'hello' })).isError, true);
  assert.equal((await call1('ig_create_post', { text: 'hello', photo_url: 'http://x.test/a.jpg' })).isError, true);
  assert.equal((await call1('ig_send_message', { chat: '@ali' })).isError, true);

  let res, cmd;
  ({ res, cmd } = await run('ig_profile', { account: 'Insta Shop', username: 'incoreservices' }, () => ({ username: 'incoreservices', followers: '2.1K', follow_state: 'Follow', account_hash: 'instagram:ig_1' })));
  assert.equal(cmd.tool, 'ig_profile');
  assert.equal(JSON.parse(res.content[0].text).followers, '2.1K');

  ({ res } = await run('ig_like', { account: 'Insta Shop', post_url: 'https://www.instagram.com/p/ABC/' }, () => ({ done: 'like', confirmed: true, account_hash: 'instagram:ig_1' })));
  assert.equal(JSON.parse(res.content[0].text).confirmed, true);
  // A like is a toggle the app checks itself: asking again goes to the app (unlike → like must work).
  ({ res } = await run('ig_like', { account: 'Insta Shop', post_url: 'https://www.instagram.com/p/ABC/' }, () => ({ already: true, state: 'liked', account_hash: 'instagram:ig_1' })));
  assert.equal(JSON.parse(res.content[0].text).already, true);
  // A comment is still sent only once.
  ({ res } = await run('ig_comment', { account: 'Insta Shop', post_url: 'https://www.instagram.com/p/ABC/', text: 'Nice!' }, () => ({ commented: true, confirmed: true, account_hash: 'instagram:ig_1' })));
  res = await call1('ig_comment', { account: 'Insta Shop', post_url: 'https://www.instagram.com/p/ABC/', text: 'Nice!' });
  assert.match(res.content[0].text, /already done/);

  ({ res } = await run('ig_screenshot', { account: 'Insta Shop' }, () => ({ url: 'https://www.instagram.com/', image_base64: '/9j/BBBB', image_mime: 'image/jpeg', account_hash: 'instagram:ig_1' })));
  assert.equal(res.content[1].type, 'image');
});

test('tiktok: tools offered with tiktok_v1, upload needs a video, likes reach the app again', async () => {
  const accounts = [{ name: 'TT Shop', platform: 'tiktok', status: 'connected', self_hash: 'tiktok:tt_1' }];
  const sync = (results = [], caps = ['privacy_v1', 'media_v1', 'facebook_v1', 'instagram_v1', 'tiktok_v1']) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.6.0', snapshot: { capabilities: caps, accounts }, results } }).then((r) => r.json());
  const names = async () => (await (await mcp({ jsonrpc: '2.0', id: 81, method: 'tools/list' })).json()).result.tools.map((t) => t.name);
  const call1 = async (name, args) => (await (await mcp({ jsonrpc: '2.0', id: 82, method: 'tools/call', params: { name, arguments: args } })).json()).result;

  await sync([], ['privacy_v1', 'media_v1', 'facebook_v1', 'instagram_v1']);
  assert.ok(!(await names()).some((n) => n.startsWith('tt_')));
  await sync();
  const offered = await names();
  for (const n of ['tt_look', 'tt_click', 'tt_list_chats', 'tt_read_chat', 'tt_send_message', 'tt_feed', 'tt_profile', 'tt_read_video', 'tt_my_videos',
    'tt_upload_video', 'tt_comment', 'tt_like', 'tt_save_video', 'tt_follow', 'tt_search', 'tt_notifications', 'tt_switch_account']) assert.ok(offered.includes(n), n);

  assert.equal((await call1('tt_upload_video', { text: 'hi' })).isError, true);
  assert.equal((await call1('tt_upload_video', { video_url: 'http://x.test/a.mp4' })).isError, true);
  assert.equal((await call1('tt_comment', { video_url: 'https://www.tiktok.com/@a/video/1', text: 'x'.repeat(151) })).isError, true);

  const pending = mcp({ jsonrpc: '2.0', id: 83, method: 'tools/call', params: { name: 'tt_like', arguments: { account: 'TT Shop', video_url: 'https://www.tiktok.com/@a/video/1' } } });
  let got;
  for (let i = 0; i < 30 && !got?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync(); }
  const cmd = got.commands[0];
  assert.equal(cmd.tool, 'tt_like');
  await sync([{ id: cmd.id, ok: true, result: { done: 'liked', confirmed: true, account_hash: 'tiktok:tt_1' } }]);
  assert.equal(JSON.parse((await (await pending).json()).result.content[0].text).confirmed, true);
  // Toggles are not blocked as repeats (the app checks the like's state); a second like reaches the app.
  const again = mcp({ jsonrpc: '2.0', id: 84, method: 'tools/call', params: { name: 'tt_like', arguments: { account: 'TT Shop', video_url: 'https://www.tiktok.com/@a/video/1' } } });
  let got2;
  for (let i = 0; i < 30 && !got2?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 100)); got2 = await sync(); }
  assert.equal(got2.commands[0].tool, 'tt_like');
  await sync([{ id: got2.commands[0].id, ok: true, result: { already: true, state: 'liked', account_hash: 'tiktok:tt_1' } }]);
  assert.equal(JSON.parse((await (await again).json()).result.content[0].text).already, true);
});

test('linkedin: tools offered with linkedin_v1, argument checks, invitations deduped', async () => {
  const accounts = [{ name: 'Sher LI', platform: 'linkedin', status: 'connected', self_hash: 'linkedin:li_1' }];
  const sync = (results = [], caps = ['privacy_v1', 'media_v1', 'facebook_v1', 'instagram_v1', 'tiktok_v1', 'linkedin_v1']) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.7.0', snapshot: { capabilities: caps, accounts }, results } }).then((r) => r.json());
  const names = async () => (await (await mcp({ jsonrpc: '2.0', id: 91, method: 'tools/list' })).json()).result.tools.map((t) => t.name);
  const call1 = async (name, args) => (await (await mcp({ jsonrpc: '2.0', id: 92, method: 'tools/call', params: { name, arguments: args } })).json()).result;

  await sync([], ['privacy_v1', 'media_v1', 'facebook_v1', 'instagram_v1', 'tiktok_v1']);
  assert.ok(!(await names()).some((n) => n.startsWith('li_')));
  await sync();
  const offered = await names();
  for (const n of ['li_look', 'li_feed', 'li_read_post', 'li_create_post', 'li_comment', 'li_react', 'li_repost', 'li_list_chats', 'li_read_chat', 'li_send_message',
    'li_profile', 'li_company', 'li_connect', 'li_invitations', 'li_respond_invitation', 'li_follow', 'li_search', 'li_read_job', 'li_notifications']) assert.ok(offered.includes(n), n);

  assert.equal((await call1('li_follow', { account: 'Sher LI' })).isError, true);
  assert.equal((await call1('li_create_post', { account: 'Sher LI' })).isError, true);
  assert.equal((await call1('li_react', { post_url: 'https://www.linkedin.com/feed/update/urn:li:activity:1/', reaction: 'angry' })).isError, true);

  const pending = mcp({ jsonrpc: '2.0', id: 93, method: 'tools/call', params: { name: 'li_connect', arguments: { account: 'Sher LI', profile: 'ali-khan-1' } } });
  let got;
  for (let i = 0; i < 30 && !got?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync(); }
  const cmd = got.commands[0];
  assert.equal(cmd.tool, 'li_connect');
  await sync([{ id: cmd.id, ok: true, result: { invited: true, account_hash: 'linkedin:li_1' } }]);
  assert.equal(JSON.parse((await (await pending).json()).result.content[0].text).invited, true);
  assert.match((await call1('li_connect', { account: 'Sher LI', profile: 'ali-khan-1' })).content[0].text, /already done/);
});

test('whatsapp v2: groups, search, chat actions, forward, labels, screen tools, reply_to only on new apps', async () => {
  const accounts = [{ name: 'Sales', platform: 'whatsapp', status: 'connected', self_hash: 'x' }];
  const sync = (results = [], caps = ['privacy_v1', 'media_v1', 'whatsapp_v2']) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.8.0', snapshot: { capabilities: caps, accounts }, results } }).then((r) => r.json());
  const run = async (name, args, answer) => {
    const pending = mcp({ jsonrpc: '2.0', id: 95, method: 'tools/call', params: { name, arguments: args } });
    let got;
    for (let i = 0; i < 30 && !got?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync(); }
    const cmd = got.commands[0];
    await sync([{ id: cmd.id, ok: true, result: answer(cmd) }]);
    return { cmd, res: (await (await pending).json()).result };
  };
  const names = async () => (await (await mcp({ jsonrpc: '2.0', id: 96, method: 'tools/list' })).json()).result.tools.map((t) => t.name);
  const call1 = async (name, args) => (await (await mcp({ jsonrpc: '2.0', id: 97, method: 'tools/call', params: { name, arguments: args } })).json()).result;

  // An older app: the new tools are not offered, and reply_to is refused instead of sending a plain message.
  await sync([], ['privacy_v1', 'media_v1']);
  assert.ok(!(await names()).includes('list_groups'));
  assert.match((await call1('send_message', { chat: 'Ali', text: 'ok', reply_to: 'false_1@c.us_A' })).content[0].text, /updated WhatsApp Multi Manager/);

  await sync();
  const offered = await names();
  for (const n of ['list_groups', 'group_info', 'search_messages', 'chat_action', 'forward_message', 'list_labels', 'set_label',
    'wa_look', 'wa_screenshot', 'wa_scroll', 'wa_click', 'wa_type', 'wa_press_key']) assert.ok(offered.includes(n), n);

  assert.equal((await call1('chat_action', { action: 'archive' })).isError, true);                       // which chat?
  assert.equal((await call1('chat_action', { chat: 'Ali', action: 'delete' })).isError, true);           // not an action
  assert.equal((await call1('forward_message', { chat: 'Ali', message_id: 'm1' })).isError, true);        // to where?

  let { cmd, res } = await run('list_groups', { account: 'Sales' }, () => ({ account: 'Sales', groups: [{ group: 'Team', members: 5 }], account_hash: 'x' }));
  assert.equal(cmd.tool, 'list_groups');
  assert.equal(JSON.parse(res.content[0].text).groups[0].group, 'Team');

  ({ cmd, res } = await run('send_message', { chat: 'Team', text: 'Hi @[Ali Raza]', reply_to: 'false_1@g.us_A' }, () => ({ sent: true, as_reply: true, account_hash: 'x' })));
  assert.equal(cmd.args.reply_to, 'false_1@g.us_A');

  // Forwarding the same message to two different chats is two messages; the same one twice is not.
  ({ res } = await run('forward_message', { chat: 'Ali', message_id: 'm1', to_chat: 'Team' }, () => ({ forwarded: true, account_hash: 'x' })));
  assert.equal(JSON.parse(res.content[0].text).forwarded, true);
  assert.match((await call1('forward_message', { chat: 'Ali', message_id: 'm1', to_chat: 'Team' })).content[0].text, /already done/);
  ({ cmd } = await run('forward_message', { chat: 'Ali', message_id: 'm1', to_chat: 'Sara' }, () => ({ forwarded: true, account_hash: 'x' })));
  assert.equal(cmd.args.to_chat, 'Sara');
});

test('facebook v2: new tools only with facebook_v2, photo_urls refused for older apps, argument checks', async () => {
  const accounts = [{ name: 'Page Admin', platform: 'facebook', status: 'connected', self_hash: 'fb:fb_1' }];
  const sync = (results = [], caps = ['privacy_v1', 'media_v1', 'facebook_v1', 'facebook_v2']) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.9.0', snapshot: { capabilities: caps, accounts }, results } }).then((r) => r.json());
  const names = async () => (await (await mcp({ jsonrpc: '2.0', id: 101, method: 'tools/list' })).json()).result.tools.map((t) => t.name);
  const call1 = async (name, args) => (await (await mcp({ jsonrpc: '2.0', id: 102, method: 'tools/call', params: { name, arguments: args } })).json()).result;

  await sync([], ['privacy_v1', 'media_v1', 'facebook_v1']);
  assert.ok(!(await names()).includes('fb_inbox'));
  assert.match((await call1('fb_create_post', { text: 'hi', photo_urls: ['https://x.example/a.jpg', 'https://x.example/b.jpg'] })).content[0].text, /needs the updated/);

  await sync();
  const offered = await names();
  for (const n of ['fb_message_requests', 'fb_respond_message_request', 'fb_moderate_comment', 'fb_inbox', 'fb_inbox_reply', 'fb_schedule_post', 'fb_page_insights', 'fb_group_requests', 'fb_group_approve']) assert.ok(offered.includes(n), n);
  assert.equal((await call1('fb_create_post', { photo_urls: ['http://x.example/a.jpg'] })).isError, true);            // https only
  assert.equal((await call1('fb_create_post', { photo_urls: 'https://x.example/a.jpg' })).isError, true);             // must be a list
  assert.equal((await call1('fb_schedule_post', { story: true, text: 'hi' })).isError, true);                          // story needs media
  assert.match((await call1('fb_schedule_post', { text: 'hi', when: 'tomorrow 6pm' })).content[0].text, /YYYY-MM-DD/);
  assert.equal((await call1('fb_group_requests', { group_url: 'https://www.facebook.com/incore' })).isError, true);
  assert.equal((await call1('fb_moderate_comment', { post_url: 'https://www.facebook.com/x/posts/1', comment: 'scam', action: 'ban' })).isError, true);
});

test('social v2: new Instagram / TikTok / LinkedIn tools and newer arguments only for the updated app', async () => {
  const accounts = [{ name: 'IG', platform: 'instagram', status: 'connected', self_hash: 'ig:1' }, { name: 'TT', platform: 'tiktok', status: 'connected', self_hash: 'tt:1' }, { name: 'LI', platform: 'linkedin', status: 'connected', self_hash: 'li:1' }];
  const v1 = ['privacy_v1', 'media_v1', 'instagram_v1', 'tiktok_v1', 'linkedin_v1'];
  const sync = (results = [], caps = [...v1, 'instagram_v2', 'tiktok_v2', 'linkedin_v2']) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.10.0', snapshot: { capabilities: caps, accounts }, results } }).then((r) => r.json());
  const names = async () => (await (await mcp({ jsonrpc: '2.0', id: 111, method: 'tools/list' })).json()).result.tools.map((t) => t.name);
  const call1 = async (name, args) => (await (await mcp({ jsonrpc: '2.0', id: 112, method: 'tools/call', params: { name, arguments: args } })).json()).result;

  await sync([], v1);
  const old = await names();
  assert.ok(!old.includes('ig_followers') && !old.includes('tt_analytics') && !old.includes('li_page_admin'));
  // An older app would ignore these and post / read something else, so the relay refuses them.
  assert.match((await call1('tt_upload_video', { account: 'TT', video_url: 'https://x.example/v.mp4', privacy: 'only_me' })).content[0].text, /privacy needs the updated/);
  assert.match((await call1('li_feed', { account: 'LI', from: 'https://www.linkedin.com/in/ali' })).content[0].text, /from needs the updated/);
  assert.match((await call1('li_comment', { account: 'LI', post_url: 'https://www.linkedin.com/feed/update/urn:li:activity:1/', text: 'hi', as_page: 'Incore' })).content[0].text, /as_page needs the updated/);

  await sync();
  const offered = await names();
  for (const n of ['ig_respond_message_request', 'ig_manage_post', 'ig_comment_action', 'ig_followers', 'tt_studio_comments', 'tt_analytics', 'tt_message_requests',
    'tt_respond_message_request', 'li_page_admin', 'li_sent_invitations', 'li_withdraw_invitation']) assert.ok(offered.includes(n), n);
  assert.equal((await call1('ig_create_post', { account: 'IG', photo_urls: ['https://x.example/1.jpg', 'http://x.example/2.jpg'] })).isError, true);
  assert.match((await call1('ig_manage_post', { account: 'IG', post_url: 'https://www.instagram.com/p/X/', action: 'edit_caption' })).content[0].text, /text/);
  assert.match((await call1('li_create_post', { account: 'LI', text: 'hi', when: '2026-12-30 10:10' })).content[0].text, /00, 15, 30 or 45/);
  assert.equal((await call1('li_create_post', { account: 'LI', document_url: 'https://x.example/a.pdf', photo_url: 'https://x.example/a.jpg' })).isError, true);
  assert.match((await call1('tt_upload_video', { account: 'TT', video_url: 'https://x.example/v.mp4', schedule_at: 'friday' })).content[0].text, /YYYY-MM-DD/);
});

test('making and posting: make_video with voice-over, video_id on posting tools, WhatsApp Status, joining groups', async () => {
  const accounts = [{ name: 'Sales', platform: 'whatsapp', status: 'connected', self_hash: 'x' }, { name: 'FB', platform: 'facebook', status: 'connected', self_hash: 'fb:1' },
    { name: 'TT', platform: 'tiktok', status: 'connected', self_hash: 'tt:1' }, { name: 'LI', platform: 'linkedin', status: 'connected', self_hash: 'li:1' }];
  const old = ['privacy_v1', 'media_v1', 'whatsapp_v2', 'facebook_v1', 'facebook_v2', 'tiktok_v1', 'tiktok_v2', 'linkedin_v1', 'linkedin_v2'];
  const sync = (results = [], caps = [...old, 'video_v1', 'status_v1', 'groups_v1']) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.11.0', snapshot: { capabilities: caps, accounts }, results } }).then((r) => r.json());
  const run = async (name, args, answer) => {
    const pending = mcp({ jsonrpc: '2.0', id: 121, method: 'tools/call', params: { name, arguments: args } });
    let got;
    for (let i = 0; i < 30 && !got?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync(); }
    const cmd = got.commands[0];
    await sync([{ id: cmd.id, ok: true, result: answer(cmd) }]);
    return { cmd, res: (await (await pending).json()).result };
  };
  const names = async () => (await (await mcp({ jsonrpc: '2.0', id: 122, method: 'tools/list' })).json()).result.tools.map((t) => t.name);
  const call1 = async (name, args) => (await (await mcp({ jsonrpc: '2.0', id: 123, method: 'tools/call', params: { name, arguments: args } })).json()).result;
  const vid = 'vid_20261223-101500-ab12';

  // An older app: none of it is offered, and video_id is refused instead of posting something else.
  await sync([], old);
  const before = await names();
  for (const n of ['make_video', 'post_status', 'join_group', 'fb_join_group', 'li_join_group']) assert.ok(!before.includes(n), n);
  assert.match((await call1('tt_upload_video', { account: 'TT', video_id: vid })).content[0].text, /video_id needs the updated/);
  assert.match((await call1('send_media', { chat: 'Ali', video_id: vid })).content[0].text, /video_id needs the updated/);

  await sync();
  const offered = await names();
  for (const n of ['make_video', 'list_videos', 'post_status', 'group_invite_info', 'join_group', 'leave_group', 'fb_join_group', 'li_join_group']) assert.ok(offered.includes(n), n);

  globalThis.__wamAi = { run: async (model, input) => ({ audio: Buffer.from('mp3:' + input.prompt).toString('base64') }) };
  try {
    // The narration is spoken by the relay and sent with the scenes; the preview comes back as a picture.
    const { cmd, res } = await run('make_video', { title: 'Ads', scenes: [{ text: 'Grow', narration: 'We bring customers' }, { text: 'Call now', background: '#16a34a' }] },
      () => ({ video_id: vid, seconds: 6, image_base64: '/9j/AAAA', image_mime: 'image/jpeg' }));
    assert.equal(cmd.args.narrations.length, 1);
    assert.equal(cmd.args.narrations[0].scene, 0);
    assert.equal(Buffer.from(cmd.args.narrations[0].data, 'base64').toString(), 'mp3:We bring customers');
    assert.ok(res.content.some((c) => c.type === 'image'));
    assert.match(res.content.find((c) => c.type === 'text').text, new RegExp(vid));
  } finally { delete globalThis.__wamAi; }
  assert.match((await call1('make_video', { scenes: [{}] })).content[0].text, /Scene 1 is empty/);
  assert.match((await call1('make_video', { scenes: [{ text: 'x', image_url: 'http://x.example/a.jpg' }] })).content[0].text, /https/);
  assert.match((await call1('make_video', { scenes: [{ text: 'x', duration: 'long' }] })).content[0].text, /scenes 1: duration must be a number/);
  assert.match((await call1('make_video', { scenes: Array.from({ length: 5 }, () => ({ narration: 'x'.repeat(400) })) })).content[0].text, /at most 1500/);
  assert.match((await call1('make_video', { scenes: [{ narration: 'hello' }] })).content[0].text, /Workers AI|Cloudflare/);

  // video_id in posting tools.
  assert.match((await call1('tt_upload_video', { account: 'TT', video_id: vid, video_url: 'https://x.example/v.mp4' })).content[0].text, /only one/);
  assert.match((await call1('fb_create_post', { account: 'FB', video_id: 'my-video' })).content[0].text, /make_video or list_videos/);
  const { cmd: sm } = await run('send_media', { chat: 'Ali', video_id: vid, caption: 'new ad' }, () => ({ sent: true }));
  assert.equal(sm.args.video_id, vid);

  // WhatsApp Status.
  assert.match((await call1('post_status', {})).content[0].text, /Give text/);
  assert.match((await call1('post_status', { text: 'hi', video_id: vid })).content[0].text, /caption, not text/);
  const { cmd: st } = await run('post_status', { video_id: vid, caption: 'New offer' }, () => ({ posted: true }));
  assert.equal(st.tool, 'post_status');

  // Groups.
  assert.match((await call1('join_group', { invite_link: 'https://example.com/abc' })).content[0].text, /chat\.whatsapp\.com/);
  const { cmd: jg } = await run('join_group', { invite_link: 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv' }, () => ({ joined: true, group: 'Dubai Leads' }));
  assert.equal(jg.tool, 'join_group');
  assert.match((await call1('fb_join_group', { account: 'FB', group_url: 'https://example.com/x' })).content[0].text, /facebook\.com\/groups/);
  assert.match((await call1('li_join_group', { account: 'LI', group_url: 'https://www.linkedin.com/company/x' })).content[0].text, /linkedin\.com\/groups/);
  assert.match((await call1('fb_join_group', { account: 'FB', group_url: 'https://www.facebook.com/groups/abc', action: 'delete' })).content[0].text, /must be one of/);
});

test('pictures, files, edits and active status: offered only to the updated app, checked, answered with pictures', async () => {
  const accounts = [{ name: 'Sales', platform: 'whatsapp', status: 'connected', self_hash: 'x' }, { name: 'FB', platform: 'facebook', status: 'connected', self_hash: 'fb:1' },
    { name: 'IG', platform: 'instagram', status: 'connected', self_hash: 'ig:1' }, { name: 'TT', platform: 'tiktok', status: 'connected', self_hash: 'tt:1' },
    { name: 'LI', platform: 'linkedin', status: 'connected', self_hash: 'li:1' }];
  const old = ['privacy_v1', 'media_v1', 'whatsapp_v2', 'facebook_v1', 'facebook_v2', 'instagram_v1', 'instagram_v2', 'tiktok_v1', 'tiktok_v2', 'linkedin_v1', 'linkedin_v2', 'video_v1', 'status_v1', 'groups_v1'];
  const sync = (results = [], caps = [...old, 'picture_v1', 'files_v1', 'presence_v1', 'webedit_v1']) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.12.0', snapshot: { capabilities: caps, accounts }, results } }).then((r) => r.json());
  const run = async (name, args, answer) => {
    const pending = mcp({ jsonrpc: '2.0', id: 131, method: 'tools/call', params: { name, arguments: args } });
    let got;
    for (let i = 0; i < 30 && !got?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync(); }
    const cmd = got.commands[0];
    await sync([{ id: cmd.id, ok: true, result: answer(cmd) }]);
    return { cmd, res: (await (await pending).json()).result };
  };
  const names = async () => (await (await mcp({ jsonrpc: '2.0', id: 132, method: 'tools/list' })).json()).result.tools;
  const call1 = async (name, args) => (await (await mcp({ jsonrpc: '2.0', id: 133, method: 'tools/call', params: { name, arguments: args } })).json()).result;
  const pic = 'pic_20261224-101500-cd34';
  const fresh = ['make_picture', 'read_file', 'active_status', 'fb_edit_message', 'ig_edit_message', 'li_edit_message', 'fb_active_status', 'ig_active_status', 'li_active_status', 'tt_active_status', 'fb_chat_media', 'ig_chat_media', 'li_chat_media', 'tt_chat_media'];

  await sync([], old);
  const before = (await names()).map((t) => t.name);
  for (const n of fresh) assert.ok(!before.includes(n), n);
  assert.ok(!before.includes('tt_edit_message'));
  assert.match((await call1('fb_create_post', { account: 'FB', picture_id: pic })).content[0].text, /picture_id needs the updated/);

  await sync();
  const tools = await names();
  for (const n of fresh) assert.ok(tools.some((t) => t.name === n), n);
  for (const n of ['fb_create_post', 'ig_create_post', 'li_create_post', 'send_media', 'post_status', 'ig_send_message'])
    assert.ok(tools.find((t) => t.name === n).inputSchema.properties.picture_id, n);

  // make_picture: the picture comes back to look at.
  assert.match((await call1('make_picture', {})).content[0].text, /empty/);
  assert.match((await call1('make_picture', { text: 'Sale', logo_url: 'http://x.example/l.png' })).content[0].text, /https/);
  const { res: mp } = await run('make_picture', { text: '50% off', footer: 'Call 0300' }, () => ({ picture_id: pic, image_base64: '/9j/BBBB', image_mime: 'image/jpeg' }));
  assert.ok(mp.content.some((c) => c.type === 'image' && c.data === '/9j/BBBB'));

  // picture_id in posts, carousels of ids, WhatsApp media and Status.
  assert.match((await call1('ig_create_post', { account: 'IG', picture_id: 'pic-1' })).content[0].text, /make_picture/);
  assert.match((await call1('ig_create_post', { account: 'IG', picture_id: pic, photo_url: 'https://x.example/a.jpg' })).content[0].text, /only one/);
  const { cmd: car } = await run('ig_create_post', { account: 'IG', text: 'New', photo_urls: [pic, 'https://x.example/b.jpg'] }, () => ({ posted: true }));
  assert.deepEqual(car.args.photo_urls, [pic, 'https://x.example/b.jpg']);
  assert.match((await call1('send_media', { chat: 'Ali', picture_id: pic, url: 'https://x.example/a.jpg' })).content[0].text, /exactly one/);
  const { cmd: sm } = await run('send_media', { chat: 'Ali', picture_id: pic }, () => ({ sent: true }));
  assert.equal(sm.args.picture_id, pic);
  const { cmd: st } = await run('post_status', { picture_id: pic, caption: 'Today only' }, () => ({ posted: true }));
  assert.equal(st.args.picture_id, pic);

  // read_file: text, and the pages of a scanned PDF as pictures.
  assert.match((await call1('read_file', {})).content[0].text, /exactly one/);
  const { res: rf } = await run('read_file', { url: 'https://x.example/menu.pdf' }, () => ({ read_as: 'pdf', pages: 2, text: '', images: [{ data: 'iVBO', mime: 'image/png' }] }));
  assert.equal(rf.content.filter((c) => c.type === 'image').length, 1);
  assert.match(rf.content[0].text, /pictures_attached/);

  // WhatsApp documents read on the PC.
  const { res: gm } = await run('get_media', { chat: 'Ali', message_id: 'm1' }, () => ({ kind: 'document', mimetype: 'application/pdf', filename: 'quote.pdf', read_as: 'pdf', pages: 1, text: 'Total: 25,000' }));
  assert.match(gm.content[0].text, /Total: 25,000/);

  // Editing and active status.
  assert.match((await call1('fb_edit_message', { account: 'FB', chat: 'Sara', old_text: 'hi', new_text: 'hi' })).content[0].text, /same as old_text/);
  const { cmd: ed } = await run('ig_edit_message', { account: 'IG', chat: 'Sara', old_text: 'See you at 5', new_text: 'See you at 6' }, () => ({ edited: true }));
  assert.equal(ed.args.new_text, 'See you at 6');
  assert.match((await call1('tt_active_status', { account: 'TT', action: 'pause' })).content[0].text, /must be one of/);
  const { cmd: as } = await run('active_status', { action: 'off' }, () => ({ active_status: 'off' }));
  assert.equal(as.tool, 'active_status');
  const { cmd: cm } = await run('li_chat_media', { account: 'LI', chat: 'Omar' }, () => ({ media: [] }));
  assert.equal(cm.tool, 'li_chat_media');
});

test('size limits: request bodies, redirect addresses, snapshots, new clients', async () => {
  // A body over the limit is refused, whether Content-Length says so or not.
  let r = await call('/register', { method: 'POST', body: { redirect_uris: ['http://localhost:1/cb'], client_name: 'x'.repeat(20000) } });
  assert.equal(r.status, 413);
  r = await handle(new Request(`${BASE}/api/index?__p=%2Fdevice%2Fsync`, { method: 'POST', headers: { ...appAuth, 'content-type': 'application/json', 'content-length': String(13 * 1024 * 1024) }, body: '{}' }));
  assert.equal(r.status, 413);
  // Streamed in without Content-Length: stopped at the limit.
  const big = new ReadableStream({ start(c) { for (let i = 0; i < 40; i++) c.enqueue(new TextEncoder().encode('x'.repeat(1024))); c.close(); } });
  r = await handle(new Request(`${BASE}/api/index?__p=%2Ftoken`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: big, duplex: 'half' }));
  assert.equal(r.status, 413);
  r = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(5 * 1024 * 1024) } });
  assert.equal(r.status, 413);

  // Redirect addresses: 5 at most, 2 KB each.
  r = await call('/register', { method: 'POST', body: { redirect_uris: ['http://localhost:1/' + 'a'.repeat(3000)] } });
  assert.equal(r.status, 400);
  r = await call('/register', { method: 'POST', body: { redirect_uris: Array.from({ length: 6 }, (_, i) => `http://localhost:${i + 1}/cb`) } });
  assert.equal(r.status, 400);

  // A status over 64 KB is not kept (the last one stays) and the check-in still works.
  const id = createHash('sha256').update(appToken).digest('hex');
  const before = JSON.stringify((await store.getDevice(id)).snapshot);
  r = await call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.12.0', snapshot: { accounts: [], junk: 'j'.repeat(70 * 1024) } } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).warning, 'snapshot-too-large');
  assert.equal(JSON.stringify((await store.getDevice(id)).snapshot), before);

  // New OAuth clients and new PCs are limited per hour.
  const { NEW_CLIENTS_PER_HOUR } = await import('../lib/oauth.js');
  const statuses = [];
  for (let i = 0; i < NEW_CLIENTS_PER_HOUR + 2; i++) statuses.push((await call('/register', { method: 'POST', body: { redirect_uris: ['http://localhost:9/cb'] } })).status);
  assert.ok(statuses.includes(429));
  const { NEW_DEVICES_PER_HOUR } = await import('../lib/device.js');
  const devices = [];
  for (let i = 0; i < NEW_DEVICES_PER_HOUR + 2; i++) {
    devices.push((await call('/device/sync', { method: 'POST', headers: { authorization: 'Bearer wam_' + randomBytes(32).toString('base64url') }, body: {} })).status);
  }
  assert.ok(devices.includes(429));
  // A PC that already exists is never refused.
  assert.equal((await call('/device/sync', { method: 'POST', headers: appAuth, body: {} })).status, 200);
});

test('hidden numbers: each PC gets only its own fingerprints; account-less tools and errors', async () => {
  const { selfHash, PRIVACY_SENTINEL } = await import('../lib/privacy.js');
  const hidden = selfHash('923001111111');
  process.env.PRIVATE_NUMBERS = '923001111111, 923005555555';
  const caps = ['privacy_v1', 'media_v1', 'video_v1', 'picture_v1', 'files_v1', 'message_react', 'facebook_v1', 'facebook_v2'];
  const visible = [{ name: 'Sales', status: 'connected', self_hash: selfHash('923002222222') }];
  const sync = (accounts, results = []) => call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.13.0', snapshot: { capabilities: caps, accounts }, results } }).then((r) => r.json());
  const run = async (name, args, answer) => {
    const pending = mcp({ jsonrpc: '2.0', id: 140, method: 'tools/call', params: { name, arguments: args } });
    let got;
    for (let i = 0; i < 30 && !got?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync(visible); }
    const cmd = got.commands[0];
    await sync(visible, [{ id: cmd.id, ...answer }]);
    return (await (await pending).json()).result;
  };
  try {
    // Anyone else's token learns nothing but "numbers are hidden".
    const stranger = await (await call('/device/sync', { method: 'POST', headers: { authorization: 'Bearer wam_' + 's'.repeat(43) }, body: { snapshot: { accounts: visible } } })).json();
    if (stranger.ok) assert.deepEqual(stranger.privateHashes, [PRIVACY_SENTINEL]);
    // This PC: its own hidden number's fingerprint (the other hidden number's never) ...
    let s = await sync([...visible, { name: 'Private', status: 'connected', self_hash: hidden }]);
    assert.deepEqual(s.privateHashes.sort(), [hidden, PRIVACY_SENTINEL].sort());
    // ... and still once the app leaves that number out of its status.
    s = await sync(visible);
    assert.deepEqual(s.privateHashes.sort(), [hidden, PRIVACY_SENTINEL].sort());
    assert.ok(!s.privateHashes.includes(selfHash('923005555555')));

    // Tools that use no account work (the app sends no account_hash for them).
    let res = await run('make_picture', { text: 'Sale' }, { ok: true, result: { picture_id: 'pic_20261224-101010-abcd', account_hash: null } });
    assert.ok(!res.isError, res.content[0].text);
    assert.match(res.content[0].text, /pic_20261224-101010-abcd/);
    assert.doesNotMatch(res.content[0].text, /account_hash/);
    res = await run('list_videos', {}, { ok: true, result: { videos: [] } });
    assert.ok(!res.isError);

    // An error about a hidden number reads like a missing account; other errors lose their fingerprints.
    res = await run('list_chats', {}, { ok: false, error: 'Account "Private" is not ready', result: { account: 'Private', account_hash: hidden } });
    assert.equal(res.isError, true);
    assert.doesNotMatch(JSON.stringify(res), /Private|Account \"/);
    res = await run('list_chats', { account: 'Sales' }, { ok: false, error: 'WhatsApp is loading', result: { account: 'Sales', account_hash: visible[0].self_hash, step: 2 } });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /WhatsApp is loading/);
    assert.doesNotMatch(res.content[0].text, /account_hash/);
  } finally {
    delete process.env.PRIVATE_NUMBERS;
  }
});

test('repeats: react, remove, react again is done three times; a spoken message is joined before speaking', async () => {
  const accounts = [{ name: 'Sales', status: 'connected', self_hash: 'x' }, { name: 'FB', platform: 'facebook', status: 'connected', self_hash: 'fb:1' }];
  const sync = (results = [], caps = ['privacy_v1', 'media_v1', 'message_react', 'facebook_v1', 'facebook_v2', 'video_v1']) =>
    call('/device/sync', { method: 'POST', headers: appAuth, body: { appVersion: '4.13.0', snapshot: { capabilities: caps, accounts }, results } }).then((r) => r.json());
  const run = async (name, args, answer = { ok: true, result: { done: true } }) => {
    const pending = mcp({ jsonrpc: '2.0', id: 150, method: 'tools/call', params: { name, arguments: args } });
    let got;
    for (let i = 0; i < 20 && !got?.commands?.length; i++) { await new Promise((r) => setTimeout(r, 100)); got = await sync(); }
    if (got?.commands?.length) await sync([{ id: got.commands[0].id, ...answer }]);
    return { reached: !!got?.commands?.length, res: (await (await pending).json()).result };
  };
  await sync();
  const react = (emoji) => run('react_to_message', { chat: 'Repeat test', message_id: 'false_1@c.us_R', emoji });
  assert.equal((await react('👍')).reached, true);
  assert.equal((await react('')).reached, true);
  const third = await react('👍');
  assert.equal(third.reached, true);
  assert.doesNotMatch(third.res.content[0].text, /already done/);
  // A plain retry is still joined.
  const retry = await react('👍');
  assert.equal(retry.reached, false);
  assert.match(retry.res.content[0].text, /already done/);

  // send_voice: the same words in the same language are joined without making the speech again.
  let spoken = 0;
  globalThis.__wamAi = { run: async (model, input) => { spoken++; return { audio: Buffer.from(`mp3:${spoken}:${input.prompt}`).toString('base64') }; } };
  try {
    const voice = (language) => run('send_voice', { phone: '923001234567', text: 'See you at five', ...(language ? { language } : {}) }, { ok: true, result: { sent: true, account_hash: 'x' } });
    assert.equal((await voice()).reached, true);
    const again = await voice();
    assert.equal(again.reached, false);
    assert.match(again.res.content[0].text, /already done/);
    assert.equal(spoken, 1);
    assert.equal((await voice('fr')).reached, true);
    assert.equal(spoken, 2);
  } finally { delete globalThis.__wamAi; }

  // photo_data over 1.5 MB is refused before anything is queued; ids in photo_urls need the newer app.
  let res = (await (await mcp({ jsonrpc: '2.0', id: 151, method: 'tools/call', params: { name: 'fb_send_message', arguments: { account: 'FB', chat: 'Ali', photo_data: 'A'.repeat(1_600_000) } } })).json()).result;
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /photo_data is too long/);
  res = (await (await mcp({ jsonrpc: '2.0', id: 152, method: 'tools/call', params: { name: 'fb_create_post', arguments: { account: 'FB', photo_urls: ['pic_20261224-101010-abcd', 'https://x.example/a.jpg'] } } })).json()).result;
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /picture_ids in photo_urls need the updated/);
  assert.equal((await sync()).commands.length, 0);
});

test('offline app and revoke', async () => {
  // Pretend the app was last seen 2 minutes ago.
  const id = createHash('sha256').update(appToken).digest('hex');
  await store.saveDevice(id, { lastSeen: new Date(Date.now() - 120000) });
  let res = await (await mcp({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'list_chats', arguments: {} } })).json();
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /not online/);

  const r = await call('/device/revoke', { method: 'POST', headers: appAuth, body: {} });
  assert.equal(r.status, 200);
  const after = await mcp({ jsonrpc: '2.0', id: 9, method: 'ping' });
  assert.equal(after.status, 401);
});
