// The Cloudflare version's storage: the relay's data lives in memory inside one Durable Object, and every change is
// also written to that object's own SQLite storage, so nothing is lost when Cloudflare restarts the object.
// No outside database. Few writes, to stay well inside Cloudflare's free limits: a PC's check-in is written at most
// once a minute (or when its status changed); commands, logins and tokens are written when they change.

import { MemoryStore, DAY, CLIENT_TTL } from './memory-store.js';
import { utf8Over, utf8Bytes, KB } from './util.js';

const NAMESPACES = ['devices', 'commands', 'clients', 'codes', 'grants'];
const DATE_FIELDS = ['createdAt', 'pickedAt', 'doneAt', 'lastSeen', 'snapshotAt', 'activeUntil', 'expireAt'];
const DEVICE_WRITE_EVERY = 60 * 1000;
// A stored row is at most 2 MB. Big strings (a photo, voice note, picture or video as base64) are kept in memory only.
const MAX_STORED_STRING = 256 * KB;
const MAX_ROW = 1_500_000;
const LOST = 'The relay restarted before the app picked this up, and its file was too large to keep, so nothing was done. Send it again.';

/** A copy of value without strings over limit bytes (at any depth). Returns [copy, whether anything was left out]. */
export function stripBig(value, limit = MAX_STORED_STRING) {
  let stripped = false;
  const walk = (v) => {
    if (typeof v === 'string') {
      if (utf8Over(v, limit)) { stripped = true; return undefined; }
      return v;
    }
    if (Array.isArray(v)) return v.map((x) => { const y = walk(x); return y === undefined ? null : y; });
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      const out = {};
      for (const [k, x] of Object.entries(v)) { const y = walk(x); if (y !== undefined) out[k] = y; }
      return out;
    }
    return v;
  };
  const copy = walk(value);
  return [copy, stripped];
}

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
      if (!NAMESPACES.includes(row.ns)) continue;
      try {
        const doc = revive(JSON.parse(row.json));
        // A command whose file was left out of storage cannot be sent any more: it is answered as not done.
        if (row.ns === 'commands' && doc.stripped && doc.status === 'queued') Object.assign(doc, { status: 'error', error: LOST, doneAt: new Date() });
        this[row.ns].set(row.id, doc);
      } catch (e) {
        console.error('persisted-store: unreadable row', row.ns, row.id, e);
      }
    }
    this.prune();
  }

  /**
   * Saves one record. Never throws: a storage error is logged and the relay carries on from memory (the record is
   * then kept in a smaller form, or only in memory until the next restart), so a check-in or a tool call never
   * fails because of it. Returns true when the full record was stored.
   */
  write(ns, doc) {
    if (!doc) return true;
    try {
      let [small, stripped] = stripBig(doc);
      let json = JSON.stringify(stripped ? { ...small, stripped: true } : small);
      if (utf8Bytes(json) > MAX_ROW) {
        // Many medium strings together: keep only the short ones.
        [small] = stripBig(doc, 16 * KB);
        json = JSON.stringify({ ...small, stripped: true });
        stripped = true;
      }
      this.sql.exec('INSERT OR REPLACE INTO docs (ns, id, json) VALUES (?, ?, ?)', ns, doc._id, json);
      return !stripped;
    } catch (e) {
      console.error('persisted-store: write failed', ns, doc._id, e);
      if (ns === 'commands') {
        // At least the command's state, so a restart does not bring back an old status.
        try {
          const { _id, device, tool, dedupKey, targetKey, status, createdAt, pickedAt, doneAt, error } = doc;
          this.sql.exec('INSERT OR REPLACE INTO docs (ns, id, json) VALUES (?, ?, ?)', ns, _id,
            JSON.stringify({ _id, device, tool, dedupKey, targetKey, status, createdAt, pickedAt, doneAt, error, args: {}, stripped: true }));
        } catch (e2) {
          console.error('persisted-store: state write failed too', ns, doc._id, e2);
        }
      }
      return false;
    }
  }

  remove(ns, id) {
    try {
      this.sql.exec('DELETE FROM docs WHERE ns = ? AND id = ?', ns, id);
    } catch (e) {
      console.error('persisted-store: delete failed', ns, id, e);
    }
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
    const changed = (snapshot && snapshot !== this.deviceSnapshot.get(id)) || 'activeUntil' in fields || 'hiddenSeen' in fields || !this.deviceWrittenAt.has(id);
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

  async failStuck(device, pickedBefore, now, long) {
    return this.writeChanged(device, () => super.failStuck(device, pickedBefore, now, long));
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
