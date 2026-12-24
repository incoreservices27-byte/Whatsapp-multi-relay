// The app's side. The app on the PC calls /device/sync every few seconds (only outgoing HTTPS from the PC):
// it sends its status and the results of finished commands, and gets the new commands back.

import { json, readBody, bearer, isAppToken, sha256, bodyLimitFor, utf8Bytes, KB } from './util.js';
import { privateHashes, PRIVACY_SENTINEL } from './privacy.js';

const COMMAND_PICKUP_LIMIT = 60 * 1000;  // a command the app did not pick up within a minute is dropped (never sent late)
// The app gives up on a command 3 minutes after receiving it (and never sends after that), so a command still
// "running" after 10 minutes means the app was closed: its outcome is unknown. Uploads and videos can take longer.
const COMMAND_RUN_LIMIT = 10 * 60 * 1000;
const LONG_COMMAND_RUN_LIMIT = 20 * 60 * 1000;
export const LONG_TOOLS = ['tt_upload_video', 'li_create_post', 'ig_create_post', 'fb_create_post', 'fb_schedule_post', 'make_video', 'post_status', 'send_media'];
const APP_DEADLINE_SECONDS = 180;
// A personal relay serves a few PCs. Only a safety cap for the database; unused PCs are forgotten after 60 days.
const MAX_DEVICES = () => Number(process.env.MAX_DEVICES) || 200;
export const NEW_DEVICES_PER_HOUR = 10;
// The app's status (accounts, report settings, capabilities) is a few KB; a bigger one is not kept.
export const MAX_SNAPSHOT_BYTES = 64 * KB;
const MAX_ACCOUNTS_CHECKED = 50;

/**
 * The hidden numbers' fingerprints this PC may know: only those of its own numbers (seen in its status, now or
 * before, since the app leaves a hidden number out of its status once it knows), never the whole list, so a token
 * cannot be used to test phone numbers in bulk. While numbers are hidden the list always has one fixed entry
 * besides, so the app (which treats an account with an unknown number as hidden whenever the list is not empty)
 * keeps hiding unknown numbers.
 */
function hashesFor(device, all) {
  if (all.size === 0) return { list: [] };
  const seen = new Set((Array.isArray(device?.hiddenSeen) ? device.hiddenSeen : []).filter((h) => all.has(h)));
  const before = seen.size;
  const accounts = Array.isArray(device?.snapshot?.accounts) ? device.snapshot.accounts.slice(0, MAX_ACCOUNTS_CHECKED) : [];
  for (const a of accounts) if (a && typeof a.self_hash === 'string' && all.has(a.self_hash)) seen.add(a.self_hash);
  return { list: [PRIVACY_SENTINEL, ...seen], seen: [...seen], changed: seen.size !== before || (device?.hiddenSeen || []).length !== seen.size };
}

export async function sync(request, store) {
  const token = bearer(request);
  if (!isAppToken(token)) return json({ ok: false, error: 'bad-token' }, 401);
  const body = await readBody(request, bodyLimitFor('/device/sync'));
  if (!body || typeof body !== 'object') return json({ ok: false, error: 'bad-body' }, 400);

  const id = sha256(token);
  const now = new Date();
  let device = await store.getDevice(id);
  if (!device) {
    if ((await store.countDevices()) >= MAX_DEVICES()) return json({ ok: false, error: 'too-many-devices' }, 403);
    if (!store.allowNew('device', NEW_DEVICES_PER_HOUR)) return json({ ok: false, error: 'too-many-new-devices' }, 429, { 'Retry-After': '600' });
  }

  const fields = { lastSeen: now, appVersion: String(body.appVersion || '').slice(0, 20) };
  let snapshotNote;
  if (body.snapshot && typeof body.snapshot === 'object' && !Array.isArray(body.snapshot)) {
    if (utf8Bytes(JSON.stringify(body.snapshot)) > MAX_SNAPSHOT_BYTES) snapshotNote = 'snapshot-too-large'; // the last one is kept
    else {
      fields.snapshot = body.snapshot;
      fields.snapshotAt = now;
    }
  }
  const hashes = hashesFor({ ...device, ...fields }, privateHashes());
  if (hashes.changed) fields.hiddenSeen = hashes.seen;
  device = await store.saveDevice(id, fields);

  for (const r of Array.isArray(body.results) ? body.results.slice(0, 50) : []) {
    if (!r || typeof r.id !== 'string') continue;
    await store.finishCommand(id, r.id, r.ok
      ? { status: 'done', result: r.result ?? null, doneAt: now }
      : { status: 'error', error: String(r.error || 'failed').slice(0, 2000), result: r.result ?? null, doneAt: now });
  }
  await store.failStuck(id, new Date(now.getTime() - COMMAND_RUN_LIMIT), now,
    { tools: LONG_TOOLS, pickedBefore: new Date(now.getTime() - LONG_COMMAND_RUN_LIMIT) });

  // A busy app (still running a command) takes no new ones, so nothing waits in the app's own queue.
  const accept = Number.isInteger(body.accept) ? Math.max(0, Math.min(3, body.accept)) : 3;
  const commands = accept > 0 ? await store.claimCommands(id, new Date(now.getTime() - COMMAND_PICKUP_LIMIT), now, accept) : [];
  const fast = !!(device.activeUntil && device.activeUntil > now);
  return json({
    ok: true,
    // deadlineSeconds: the app must not start (or finish typing) the command after this many seconds.
    commands: commands.map((c) => ({ id: c._id, tool: c.tool, args: c.args || {}, deadlineSeconds: APP_DEADLINE_SECONDS })),
    // Fingerprints of this PC's numbers that are hidden from AI (the app hides them too, as a second guard).
    privateHashes: hashes.list,
    // While Claude is using the connector, the app checks every 2 s instead of every 10 s.
    pollSeconds: fast || commands.length ? 2 : 15,
    serverTime: now.toISOString(),
    ...(snapshotNote ? { warning: snapshotNote } : {}),
  });
}

/** The app turns off AI control or makes a new token: everything linked to the old token is deleted. */
export async function revoke(request, store) {
  const token = bearer(request);
  if (!isAppToken(token)) return json({ ok: false, error: 'bad-token' }, 401);
  await store.deleteDevice(sha256(token));
  return json({ ok: true });
}
