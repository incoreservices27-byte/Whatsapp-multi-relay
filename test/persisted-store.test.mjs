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
