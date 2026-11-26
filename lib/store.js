// Storage for the relay. MongoDB in production (MONGODB_URI, the same Atlas database the dashboard uses, but a
// separate database name so nothing of the dashboard is touched). An in-memory store is used by the tests.
//
// Collections (all small):
//   devices   one per app install: _id = sha256(app token), last snapshot, last seen
//   commands  tool calls waiting for / done by the app (auto-deleted after a day)
//   clients   OAuth clients registered by Claude (dynamic client registration)
//   codes     OAuth authorization codes (10 minutes)
//   grants    OAuth access / refresh tokens (hashed), each linked to a device

import { MongoClient } from 'mongodb';

const DAY = 24 * 3600 * 1000;
const DEVICE_TTL = 60 * DAY; // a PC that has not checked in for 60 days is forgotten
const CLIENT_TTL = 400 * DAY;
export const STUCK = 'The app did not report back in time. The action may or may not have happened: check (for a message, with read_chat) before trying again.';

class MemoryStore {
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

class MongoStore {
  constructor(uri, dbName) {
    // Few connections per function instance: the free Atlas tier allows 500 in total.
    this.client = new MongoClient(uri, { maxPoolSize: 5, minPoolSize: 0, serverSelectionTimeoutMS: 8000, appName: 'wam-mcp-relay' });
    this.ready = this.client.connect().then(async () => {
      this.db = this.client.db(dbName);
      const c = (name) => this.db.collection(name);
      this.c = { devices: c('devices'), commands: c('commands'), clients: c('clients'), codes: c('codes'), grants: c('grants') };
      // Old records delete themselves (MongoDB TTL indexes). Errors here are not fatal.
      await Promise.all([
        this.c.commands.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
        this.c.commands.createIndex({ device: 1, status: 1, createdAt: 1 }),
        this.c.codes.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
        this.c.grants.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
        this.c.grants.createIndex({ device: 1 }),
        this.c.commands.createIndex({ device: 1, dedupKey: 1, createdAt: -1 }),
        this.c.devices.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
        this.c.clients.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
      ]).catch(() => {});
    });
    // A failed connection is reported on first use; the next request makes a new connection.
    this.ready.catch(() => { this.failed = true; this.client.close().catch(() => {}); });
  }
  async col(name) { await this.ready; return this.c[name]; }
  async getDevice(id) { return (await this.col('devices')).findOne({ _id: id }); }
  async countDevices() { return (await this.col('devices')).estimatedDocumentCount(); }
  async saveDevice(id, fields) {
    return (await this.col('devices')).findOneAndUpdate(
      { _id: id },
      { $set: { ...fields, expireAt: new Date(Date.now() + DEVICE_TTL) }, $setOnInsert: { createdAt: new Date() } },
      { upsert: true, returnDocument: 'after' },
    );
  }
  async deleteDevice(id) {
    await (await this.col('devices')).deleteOne({ _id: id });
    await (await this.col('commands')).deleteMany({ device: id });
    await (await this.col('grants')).deleteMany({ device: id });
  }
  async insertCommand(cmd) { await (await this.col('commands')).insertOne({ ...cmd, expireAt: new Date(cmd.createdAt.getTime() + DAY) }); }
  async findRecentCommand(device, dedupKey, since) {
    return (await this.col('commands')).findOne({ device, dedupKey, createdAt: { $gte: since }, status: { $ne: 'expired' } }, { sort: { createdAt: -1 } });
  }
  async getCommand(device, id) { return (await this.col('commands')).findOne({ _id: id, device }); }
  async claimCommands(device, notBefore, now, max) {
    const commands = await this.col('commands');
    await commands.updateMany({ device, status: 'queued', createdAt: { $lt: notBefore } }, { $set: { status: 'expired', doneAt: now } });
    const out = [];
    for (let i = 0; i < max; i++) {
      const c = await commands.findOneAndUpdate(
        { device, status: 'queued' },
        { $set: { status: 'running', pickedAt: now } },
        { sort: { createdAt: 1 }, returnDocument: 'after' },
      );
      if (!c) break;
      out.push(c);
    }
    return out;
  }
  async finishCommand(device, id, fields) {
    const r = await (await this.col('commands')).updateOne({ _id: id, device, status: { $in: ['running', 'queued'] } }, { $set: fields });
    return r.modifiedCount > 0;
  }
  async failStuck(device, pickedBefore, now) {
    await (await this.col('commands')).updateMany(
      { device, status: 'running', pickedAt: { $lt: pickedBefore } },
      { $set: { status: 'error', error: STUCK, doneAt: now } },
    );
  }
  async putClient(client) { await (await this.col('clients')).insertOne({ ...client, expireAt: new Date(Date.now() + CLIENT_TTL) }); }
  async getClient(id) { return (await this.col('clients')).findOne({ _id: id }); }
  async putCode(code) { await (await this.col('codes')).insertOne(code); }
  async takeCode(id) { return (await this.col('codes')).findOneAndDelete({ _id: id }); }
  async putGrant(grant) { await (await this.col('grants')).insertOne(grant); }
  async getGrant(id) { return (await this.col('grants')).findOne({ _id: id }); }
  async deleteGrant(id) { await (await this.col('grants')).deleteOne({ _id: id }); }
  async takeGrant(id) { return (await this.col('grants')).findOneAndDelete({ _id: id }); }
}

let shared = null;

/** The store for this function instance (reused between requests, like the database connection). */
export function getStore() {
  if (shared && !shared.failed) return shared;
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;
  shared = new MongoStore(uri, process.env.MONGODB_DB || 'wam_mcp_relay');
  return shared;
}

export function setStoreForTests(store) { shared = store; }
export function memoryStore() { return new MemoryStore(); }
export function mongoStore(uri, dbName) { return new MongoStore(uri, dbName); }
