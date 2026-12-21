// The app's side. The app on the PC calls /device/sync every few seconds (only outgoing HTTPS from the PC):
// it sends its status and the results of finished commands, and gets the new commands back.

import { json, readBody, bearer, isAppToken, sha256 } from './util.js';
import { privateHashes } from './privacy.js';

const COMMAND_PICKUP_LIMIT = 60 * 1000;  // a command the app did not pick up within a minute is dropped (never sent late)
// The app gives up on a command 3 minutes after receiving it (and never sends after that), so a command still
// "running" after 10 minutes means the app was closed: its outcome is unknown.
const COMMAND_RUN_LIMIT = 10 * 60 * 1000;
const APP_DEADLINE_SECONDS = 180;
// Only a safety cap for the database; unused PCs are forgotten after 60 days.
const MAX_DEVICES = Number(process.env.MAX_DEVICES || 1000);

export async function sync(request, store) {
  const token = bearer(request);
  if (!isAppToken(token)) return json({ ok: false, error: 'bad-token' }, 401);
  const body = await readBody(request);
  if (!body || typeof body !== 'object') return json({ ok: false, error: 'bad-body' }, 400);

  const id = sha256(token);
  const now = new Date();
  let device = await store.getDevice(id);
  if (!device && (await store.countDevices()) >= MAX_DEVICES) return json({ ok: false, error: 'too-many-devices' }, 403);

  const fields = { lastSeen: now, appVersion: String(body.appVersion || '').slice(0, 20) };
  if (body.snapshot && typeof body.snapshot === 'object') {
    fields.snapshot = body.snapshot;
    fields.snapshotAt = now;
  }
  device = await store.saveDevice(id, fields);

  for (const r of Array.isArray(body.results) ? body.results.slice(0, 50) : []) {
    if (!r || typeof r.id !== 'string') continue;
    await store.finishCommand(id, r.id, r.ok
      ? { status: 'done', result: r.result ?? null, doneAt: now }
      : { status: 'error', error: String(r.error || 'failed').slice(0, 2000), result: r.result ?? null, doneAt: now });
  }
  await store.failStuck(id, new Date(now.getTime() - COMMAND_RUN_LIMIT), now);

  // A busy app (still running a command) takes no new ones, so nothing waits in the app's own queue.
  const accept = Number.isInteger(body.accept) ? Math.max(0, Math.min(3, body.accept)) : 3;
  const commands = accept > 0 ? await store.claimCommands(id, new Date(now.getTime() - COMMAND_PICKUP_LIMIT), now, accept) : [];
  const fast = !!(device.activeUntil && device.activeUntil > now);
  return json({
    ok: true,
    // deadlineSeconds: the app must not start (or finish typing) the command after this many seconds.
    commands: commands.map((c) => ({ id: c._id, tool: c.tool, args: c.args || {}, deadlineSeconds: APP_DEADLINE_SECONDS })),
    // Fingerprints of the numbers hidden from AI (the app hides them too, as a second guard).
    privateHashes: [...privateHashes()],
    // While Claude is using the connector, the app checks every 2 s instead of every 10 s.
    pollSeconds: fast || commands.length ? 2 : 15,
    serverTime: now.toISOString(),
  });
}

/** The app turns off AI control or makes a new token: everything linked to the old token is deleted. */
export async function revoke(request, store) {
  const token = bearer(request);
  if (!isAppToken(token)) return json({ ok: false, error: 'bad-token' }, 401);
  await store.deleteDevice(sha256(token));
  return json({ ok: true });
}
