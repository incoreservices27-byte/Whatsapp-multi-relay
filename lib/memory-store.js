// The relay's data kept in memory: used by the tests, and (saved to disk after every change) by the Cloudflare
// version (lib/persisted-store.js). Same methods as the MongoDB store in store.js.

export const DAY = 24 * 3600 * 1000;
export const DEVICE_TTL = 60 * DAY; // a PC that has not checked in for 60 days is forgotten
export const CLIENT_TTL = 400 * DAY;
export const STUCK = 'The app did not report back in time. The action may or may not have happened: check (for a message, with read_chat) before trying again.';

export class MemoryStore {
  constructor() {
    this.devices = new Map();
    this.commands = new Map();
    this.clients = new Map();
    this.codes = new Map();
    this.grants = new Map();
  }
  async getDevice(id) { return this.devices.get(id) || null; }
  async countDevices() { return this.devices.size; }
  async saveDevice(id, fields) {
    const d = this.devices.get(id) || { _id: id, createdAt: new Date() };
    d.expireAt = new Date(Date.now() + DEVICE_TTL);
    Object.assign(d, fields);
    this.devices.set(id, d);
    return d;
  }
  async deleteDevice(id) {
    this.devices.delete(id);
    for (const [k, c] of this.commands) if (c.device === id) this.commands.delete(k);
    for (const [k, g] of this.grants) if (g.device === id) this.grants.delete(k);
  }
  async insertCommand(cmd) { this.commands.set(cmd._id, { ...cmd }); }
  async findRecentCommand(device, dedupKey, since) {
    return [...this.commands.values()].filter((c) => c.device === device && c.dedupKey === dedupKey && c.createdAt >= since && c.status !== 'expired')
      .sort((a, b) => b.createdAt - a.createdAt)[0] || null;
  }
  async getCommand(device, id) {
    const c = this.commands.get(id);
    return c && c.device === device ? { ...c } : null;
  }
  async claimCommands(device, notBefore, now, max) {
    const out = [];
    const queued = [...this.commands.values()]
      .filter((c) => c.device === device && c.status === 'queued')
      .sort((a, b) => a.createdAt - b.createdAt);
    for (const c of queued) {
      if (c.createdAt < notBefore) { c.status = 'expired'; c.doneAt = now; continue; }
      if (out.length >= max) break;
      c.status = 'running';
      c.pickedAt = now;
      out.push({ ...c });
    }
    return out;
  }
  async finishCommand(device, id, fields) {
    const c = this.commands.get(id);
    if (!c || c.device !== device || (c.status !== 'running' && c.status !== 'queued')) return false;
    Object.assign(c, fields);
    return true;
  }
  async failStuck(device, pickedBefore, now) {
    for (const c of this.commands.values()) {
      if (c.device === device && c.status === 'running' && c.pickedAt < pickedBefore) {
        Object.assign(c, { status: 'error', error: STUCK, doneAt: now });
      }
    }
  }
  async putClient(client) { this.clients.set(client._id, client); }
  async getClient(id) { return this.clients.get(id) || null; }
  async putCode(code) { this.codes.set(code._id, code); }
  async takeCode(id) {
    const c = this.codes.get(id) || null;
    this.codes.delete(id);
    return c;
  }
  async putGrant(grant) { this.grants.set(grant._id, grant); }
  async getGrant(id) { return this.grants.get(id) || null; }
  async deleteGrant(id) { this.grants.delete(id); }
  async takeGrant(id) {
    const g = this.grants.get(id) || null;
    this.grants.delete(id);
    return g;
  }
}
