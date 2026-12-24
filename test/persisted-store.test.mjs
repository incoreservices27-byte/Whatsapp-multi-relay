// The Cloudflare storage keeps everything across a restart of the Durable Object, and writes little.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PersistedStore } from '../lib/persisted-store.js';
import { sqliteForTests } from './sqlite-adapter.mjs';

test('data survives a restart; old records are forgotten', async () => {
  const sql = sqliteForTests();
  let store = new PersistedStore(sql);
  const now = new Date();
  await store.saveDevice('dev1', { lastSeen: now, snapshot: { accounts: [{ name: 'Sales' }] } });
  await store.putClient({ _id: 'c1', name: 'Claude', redirectUris: ['https://claude.ai/api/mcp/auth_callback'], createdAt: now });
  await store.putGrant({ _id: 'g1', kind: 'access', clientId: 'c1', device: 'dev1', expireAt: new Date(Date.now() + 3600e3) });
  await store.putGrant({ _id: 'g2', kind: 'access', clientId: 'c1', device: 'dev1', expireAt: new Date(Date.now() - 1000) }); // expired
  await store.insertCommand({ _id: 'cmd1', device: 'dev1', tool: 'read_chat', args: {}, status: 'queued', createdAt: now });
  await store.insertCommand({ _id: 'old', device: 'dev1', tool: 'read_chat', args: {}, status: 'done', createdAt: new Date(Date.now() - 2 * 86400e3) });
  const claimed = await store.claimCommands('dev1', new Date(Date.now() - 60000), new Date(), 3);
  assert.deepEqual(claimed.map((c) => c._id), ['cmd1']);

  // Restart: a new store over the same storage.
  store = new PersistedStore(sql);
  const d = await store.getDevice('dev1');
  assert.equal(d.snapshot.accounts[0].name, 'Sales');
  assert.ok(d.lastSeen instanceof Date);
  assert.equal((await store.getClient('c1')).name, 'Claude');
  assert.ok(await store.getGrant('g1'));
  assert.equal(await store.getGrant('g2'), null); // expired tokens are dropped
  assert.equal((await store.getCommand('dev1', 'cmd1')).status, 'running');
  assert.equal(await store.getCommand('dev1', 'old'), null); // older than a day
  assert.ok(await store.finishCommand('dev1', 'cmd1', { status: 'done', result: { ok: true }, doneAt: new Date() }));
  store = new PersistedStore(sql);
  assert.equal((await store.getCommand('dev1', 'cmd1')).status, 'done');
  assert.ok(await store.takeGrant('g1'));
  store = new PersistedStore(sql);
  assert.equal(await store.getGrant('g1'), null);
});

test('a PC checking in every few seconds is written at most once a minute', async () => {
  const sql = sqliteForTests();
  const store = new PersistedStore(sql);
  let writes = 0;
  const exec = sql.exec.bind(sql);
  sql.exec = (q, ...p) => { if (/^INSERT/i.test(q)) writes++; return exec(q, ...p); };
  const snapshot = { accounts: [{ name: 'Sales' }] };
  for (let i = 0; i < 20; i++) await store.saveDevice('dev1', { lastSeen: new Date(), snapshot });
  assert.equal(writes, 1);
  await store.saveDevice('dev1', { lastSeen: new Date(), snapshot: { accounts: [{ name: 'Support' }] } }); // changed
  assert.equal(writes, 2);
});

test('big strings at any depth are kept in memory only; a storage error never breaks a check-in', async () => {
  const sql = sqliteForTests();
  let store = new PersistedStore(sql);
  const now = new Date();
  const photo = 'A'.repeat(1_400_000);
  const accents = 'é'.repeat(150_000); // 150,000 characters but 300,000 bytes in UTF-8
  await store.insertCommand({ _id: 'c1', device: 'd', tool: 'fb_send_message', args: { chat: 'Ali', photo_data: photo }, status: 'queued', createdAt: now });
  await store.finishCommand('d', 'c1', { status: 'done', result: { deep: [{ pages: [{ data: accents, n: 1 }] }], short: 'ok' }, doneAt: now });
  assert.equal((await store.getCommand('d', 'c1')).args.photo_data.length, 1_400_000); // memory keeps it
  const row = JSON.parse(sql.exec("SELECT json FROM docs WHERE id = 'c1'")[0].json);
  assert.equal(row.args.photo_data, undefined);
  assert.equal(row.result.deep[0].pages[0].data, undefined);
  assert.equal(row.result.deep[0].pages[0].n, 1);
  assert.equal(row.result.short, 'ok');
  assert.equal(row.stripped, true);

  // A queued command whose file was not stored is not sent after a restart without it.
  await store.insertCommand({ _id: 'c2', device: 'd', tool: 'send_media', args: { phone: '1', data: photo }, status: 'queued', createdAt: new Date() });
  store = new PersistedStore(sql);
  const c2 = await store.getCommand('d', 'c2');
  assert.equal(c2.status, 'error');
  assert.match(c2.error, /restarted/);
  assert.equal((await store.claimCommands('d', new Date(Date.now() - 60000), new Date(), 3)).length, 0);

  // Storage refuses every write: nothing throws, the relay carries on from memory.
  const exec = sql.exec.bind(sql);
  sql.exec = (q, ...p) => { if (/^INSERT/i.test(q)) throw new Error('SQLITE_TOOBIG'); return exec(q, ...p); };
  await store.insertCommand({ _id: 'c3', device: 'd', tool: 'read_chat', args: {}, status: 'queued', createdAt: new Date() });
  assert.equal((await store.claimCommands('d', new Date(Date.now() - 60000), new Date(), 3)).map((c) => c._id).join(), 'c3');
  assert.ok(await store.finishCommand('d', 'c3', { status: 'done', result: { ok: true }, doneAt: new Date() }));
  await store.saveDevice('d', { lastSeen: new Date(), snapshot: { accounts: [] } });
  assert.equal((await store.getCommand('d', 'c3')).status, 'done');
});
