// The Cloudflare version's storage: the relay's data lives in memory inside one Durable Object, and every change is
// also written to that object's own SQLite storage, so nothing is lost when Cloudflare restarts the object.
// No outside database. Few writes, to stay well inside Cloudflare's free limits: a PC's check-in is written at most
// once a minute (or when its status changed); commands, logins and tokens are written when they change.

import { MemoryStore, DAY, CLIENT_TTL } from './memory-store.js';

const NAMESPACES = ['devices', 'commands', 'clients', 'codes', 'grants'];
const DATE_FIELDS = ['createdAt', 'pickedAt', 'doneAt', 'lastSeen', 'snapshotAt', 'activeUntil', 'expireAt'];
const DEVICE_WRITE_EVERY = 60 * 1000;

function revive(doc) {
  for (const f of DATE_FIELDS) if (typeof doc[f] === 'string') doc[f] = new Date(doc[f]);
  return doc;
}

export class PersistedStore extends MemoryStore {
  /** sql: a Durable Object's ctx.storage.sql (or anything with exec(query, ...params) returning iterable rows). */
  constructor(sql) {
    super();
    this.sql = sql;
    this.deviceWrittenAt = new Map();
    this.deviceSnapshot = new Map();
    sql.exec('CREATE TABLE IF NOT EXISTS docs (ns TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (ns, id))');
    for (const row of sql.exec('SELECT ns, id, json FROM docs')) {
      if (NAMESPACES.includes(row.ns)) this[row.ns].set(row.id, revive(JSON.parse(row.json)));
    }
    this.prune();
  }

  write(ns, doc) {
    if (!doc) return;
    let json = JSON.stringify(doc);
    // A photo, voice note or picture in a command is kept in memory only (a stored row is at most 2 MB).
    if (ns === 'commands' && json.length > 1_500_000) {
      const strip = (o) => (o && typeof o === 'object' ? { ...o, data: undefined, thumbnail: undefined, image_base64: undefined, images: undefined, narrations: undefined, stripped: true } : o);
      json = JSON.stringify({ ...doc, args: strip(doc.args), result: strip(doc.result) });
    }
    this.sql.exec('INSERT OR REPLACE INTO docs (ns, id, json) VALUES (?, ?, ?)', ns, doc._id, json);
  }

  remove(ns, id) {
    this.sql.exec('DELETE FROM docs WHERE ns = ? AND id = ?', ns, id);
  }

  /** Forgets old records: commands after a day, used or expired codes and tokens, PCs unseen for 60 days, old clients. */
  prune(now = Date.now()) {
    const drop = (ns, isOld) => {
      for (const [id, doc] of this[ns]) if (isOld(doc)) { this[ns].delete(id); this.remove(ns, id); }
    };
    drop('commands', (c) => now - new Date(c.createdAt).getTime() > DAY);
    drop('codes', (c) => c.expireAt && new Date(c.expireAt).getTime() < now);
    drop('grants', (g) => g.expireAt && new Date(g.expireAt).getTime() < now);
    drop('devices', (d) => d.expireAt && new Date(d.expireAt).getTime() < now);
    drop('clients', (c) => c.createdAt && now - new Date(c.createdAt).getTime() > CLIENT_TTL);
  }

  async saveDevice(id, fields) {
    const d = await super.saveDevice(id, fields);
    const now = Date.now();
    const snapshot = fields.snapshot ? JSON.stringify(fields.snapshot) : null;
    const changed = (snapshot && snapshot !== this.deviceSnapshot.get(id)) || 'activeUntil' in fields || !this.deviceWrittenAt.has(id);
    if (changed || now - this.deviceWrittenAt.get(id) > DEVICE_WRITE_EVERY) {
      this.write('devices', d);
      this.deviceWrittenAt.set(id, now);
      if (snapshot) this.deviceSnapshot.set(id, snapshot);
    }
    return d;
  }

  async deleteDevice(id) {
    const commands = [...this.commands.values()].filter((c) => c.device === id).map((c) => c._id);
    const grants = [...this.grants.values()].filter((g) => g.device === id).map((g) => g._id);
    await super.deleteDevice(id);
    this.remove('devices', id);
    for (const c of commands) this.remove('commands', c);
    for (const g of grants) this.remove('grants', g);
    this.deviceWrittenAt.delete(id);
    this.deviceSnapshot.delete(id);
  }

  async insertCommand(cmd) {
    await super.insertCommand(cmd);
    this.write('commands', this.commands.get(cmd._id));
  }

  /** Writes the commands of a device whose status changed during fn. */
  async writeChanged(device, fn) {
    const before = new Map([...this.commands.values()].filter((c) => c.device === device).map((c) => [c._id, c.status]));
    const result = await fn();
    for (const c of this.commands.values()) if (c.device === device && before.get(c._id) !== c.status) this.write('commands', c);
    return result;
  }

  async claimCommands(device, notBefore, now, max) {
    return this.writeChanged(device, () => super.claimCommands(device, notBefore, now, max));
  }

  async failStuck(device, pickedBefore, now) {
    return this.writeChanged(device, () => super.failStuck(device, pickedBefore, now));
  }

  async finishCommand(device, id, fields) {
    const done = await super.finishCommand(device, id, fields);
    if (done) this.write('commands', this.commands.get(id));
    return done;
  }

  async putClient(client) { await super.putClient(client); this.write('clients', client); }
  async putCode(code) { await super.putCode(code); this.write('codes', code); }
  async putGrant(grant) { await super.putGrant(grant); this.write('grants', grant); }
  async takeCode(id) { const c = await super.takeCode(id); this.remove('codes', id); return c; }
  async deleteGrant(id) { await super.deleteGrant(id); this.remove('grants', id); }
  async takeGrant(id) { const g = await super.takeGrant(id); this.remove('grants', id); return g; }
}
