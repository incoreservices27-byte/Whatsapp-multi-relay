// The MCP endpoint (Streamable HTTP, stateless, JSON responses). Each tool call becomes a command for the
// app; the relay waits for the app's answer (the app checks every 2 s while Claude is active).

import { WHATSAPP_MORE_TOOLS, WHATSAPP_MORE_NAMES, WHATSAPP_MORE_DEDUPED, WHATSAPP_MORE_INSTRUCTIONS, whatsappMoreArgsProblem, WA_V2 } from './whatsapp-more.js';
import { randomUUID } from 'node:crypto';
import { json, readBody, sleep, sha256, bodyLimitFor } from './util.js';
import { privateHashes, isHidden, PRIVACY_CAPABILITY } from './privacy.js';
import { mediaAnswer, speak, TTS_LANGUAGES } from './media.js';
import {
  FACEBOOK_TOOLS, FACEBOOK_DEDUPED, FACEBOOK_INSTRUCTIONS, facebookArgsProblem,
} from './facebook.js';
import {
  INSTAGRAM_TOOLS, INSTAGRAM_DEDUPED, INSTAGRAM_INSTRUCTIONS, instagramArgsProblem,
} from './instagram.js';
import {
  TIKTOK_TOOLS, TIKTOK_DEDUPED, TIKTOK_INSTRUCTIONS, tiktokArgsProblem,
} from './tiktok.js';
import {
  LINKEDIN_TOOLS, LINKEDIN_DEDUPED, LINKEDIN_INSTRUCTIONS, linkedinArgsProblem,
} from './linkedin.js';
import { webAnswer, NEWER_ARGS } from './web-tools.js';
import { PICTURE_V1, MORE_TOOLS, MORE_WEB_TOOLS, MORE_NAMES, MORE_DEDUPED, MORE_WAIT_MS, MORE_INSTRUCTIONS, PICTURE_ID_TOOLS, pictureIdArg, moreArgsProblem, filesAnswer } from './more.js';
import { VIDEO_V1, CREATIVE_TOOLS, CREATIVE_NAMES, CREATIVE_DEDUPED, CREATIVE_WAIT_MS, CREATIVE_INSTRUCTIONS, creativeArgsProblem, narrationsFor, videoIdArg } from './creative.js';

// Website platforms: their tools, the ones not to repeat, and the checks before a command is queued.
const WEB_TOOLS = [...FACEBOOK_TOOLS, ...INSTAGRAM_TOOLS, ...TIKTOK_TOOLS, ...LINKEDIN_TOOLS, ...MORE_WEB_TOOLS];
const WEB_TOOL_NAMES = new Set(WEB_TOOLS.map((t) => t.name));
const WEB_DEDUPED = new Set([...MORE_DEDUPED, ...FACEBOOK_DEDUPED, ...INSTAGRAM_DEDUPED, ...TIKTOK_DEDUPED, ...LINKEDIN_DEDUPED]);
const ARGS_CHECKS = { fb: facebookArgsProblem, ig: instagramArgsProblem, tt: tiktokArgsProblem, li: linkedinArgsProblem };
const webArgsProblem = (name, args) => moreArgsProblem(name, args) || (ARGS_CHECKS[name.split('_')[0]] || (() => null))(name, args);

export const SERVER_VERSION = '1.13.0';
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const ONLINE_WITHIN = 45 * 1000; // the app checks in every 10 s at most; older than this = not running

const INSTRUCTIONS = `Controls WhatsApp Multi Manager, a Windows app with several WhatsApp numbers ("accounts") logged in.
Start with get_status to see the accounts and whether the app is online.
send_message sends a REAL WhatsApp message from the user's number. Only send what the user asked for; when the
wording or the recipient is your own suggestion, show it to the user and get a yes first. Never send bulk or
unsolicited messages (WhatsApp may ban the number). Phone numbers need the country code (e.g. 923001234567).
Use read_chat before replying so the reply fits the conversation.
read_chat gives chat_id (the chat's name, which is how every tool names a chat) and a message_id for every message:
use those ids with react_to_message, edit_message and delete_message. An edit or a delete changes what people already
saw, so do it only on a message the user pointed at; when it is your own idea, quote the message and ask first.
Reacting, editing and deleting need "Allow sending messages" in the app, and WhatsApp limits edits to 15 minutes and
deleting for everyone to about 2 days.
${WHATSAPP_MORE_INSTRUCTIONS}
${FACEBOOK_INSTRUCTIONS}
${INSTAGRAM_INSTRUCTIONS}
${TIKTOK_INSTRUCTIONS}
${LINKEDIN_INSTRUCTIONS}
${CREATIVE_INSTRUCTIONS}

${MORE_INSTRUCTIONS}`;

const account = {
  type: 'string',
  description: 'The WhatsApp number to use, by its name in the app (see get_status). Case-insensitive. May be left out when only one account is connected.',
};

export const TOOLS = [
  {
    name: 'get_status',
    title: 'App status',
    description: 'Whether the app is online, the WhatsApp accounts (connected or not, unread count), the unanswered-chats report settings and its last result, and the AI sending limits.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'list_chats',
    title: 'List chats',
    description: 'Lists recent chats of one account with the last message, who wrote it, time, unread count and phone number. Nothing is opened or marked as read.',
    inputSchema: {
      type: 'object',
      properties: {
        account,
        filter: {
          type: 'string',
          enum: ['all', 'unread', 'waiting_on_us', 'waiting_on_them'],
          default: 'all',
          description: 'waiting_on_us = the other side wrote last (needs our reply); waiting_on_them = we wrote last.',
        },
        search: { type: 'string', description: 'Only chats whose name, number or last message contains this text.' },
        hours: { type: 'integer', minimum: 1, maximum: 720, default: 24, description: 'Only chats with a message in the last N hours.' },
        include_groups: { type: 'boolean', default: true },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'read_chat',
    title: 'Read a chat',
    description: 'Reads the latest messages of one chat (by exact chat name or by phone number). Read only: the chat is not opened and nothing is marked as read.',
    inputSchema: {
      type: 'object',
      properties: {
        account,
        chat: { type: 'string', description: 'Exact chat name as shown in WhatsApp (contact or group name).' },
        phone: { type: 'string', description: 'Phone number with country code, digits only or with +, e.g. 923001234567.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
        before_message_id: { type: 'string', maxLength: 200, description: 'Read the messages OLDER than this message_id (paging back; needs the updated app).' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'send_message',
    title: 'Send a WhatsApp message',
    description: 'Sends a text message from one account. Give EITHER phone (any number on WhatsApp, also a new chat) OR chat (exact name of an existing chat or group). Line breaks and emoji are kept. WhatsApp formatting works (*bold*, _italic_). The app types it like a person and checks it went out.',
    inputSchema: {
      type: 'object',
      properties: {
        account,
        phone: { type: 'string', description: 'Recipient phone number with country code, e.g. 923001234567 or +92 300 1234567.' },
        chat: { type: 'string', description: 'Exact name of an existing chat or group.' },
        text: { type: 'string', minLength: 1, maxLength: 4000, description: 'The message. In a group, @[Their Name] or @+923001234567 tags a member and @[everyone] tags all (needs the updated app).' },
        reply_to: { type: 'string', maxLength: 200, description: 'Optional message_id (from read_chat) to answer as a quoted reply (needs the updated app).' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'react_to_message',
    title: 'React to a message',
    description: 'Adds, changes or removes OUR emoji reaction on one message (ours or theirs). An empty emoji removes our reaction. Nothing is opened and nothing is marked as read. message_id comes from read_chat.',
    inputSchema: {
      type: 'object',
      properties: {
        account,
        chat: { type: 'string', description: 'Exact chat name (read_chat gives it as chat_id).' },
        phone: { type: 'string', description: 'The chat\'s phone number with country code, e.g. 923001234567.' },
        message_id: { type: 'string', minLength: 1, maxLength: 200, description: 'The message_id from read_chat, e.g. false_923001234567@c.us_3EB0...' },
        emoji: { type: 'string', maxLength: 16, description: 'One emoji (👍 ❤️ ✅ ...). Send "" to remove our reaction.' },
      },
      required: ['message_id', 'emoji'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    requires: 'message_react',
  },
  {
    name: 'edit_message',
    title: 'Edit one of our messages',
    description: 'Rewrites one of OUR OWN messages (WhatsApp allows it for 15 minutes after sending, and the message then shows "edited"). The chat is opened to do it, so it is marked as read. If WhatsApp refuses, nothing is changed.',
    inputSchema: {
      type: 'object',
      properties: {
        account,
        chat: { type: 'string', description: 'Exact chat name (read_chat gives it as chat_id).' },
        phone: { type: 'string', description: 'The chat\'s phone number with country code.' },
        message_id: { type: 'string', minLength: 1, maxLength: 200, description: 'The message_id from read_chat. Only a message we sent can be edited.' },
        text: { type: 'string', minLength: 1, maxLength: 4000, description: 'The new text (replaces the whole message).' },
      },
      required: ['message_id', 'text'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    requires: 'message_edit',
  },
  {
    name: 'delete_message',
    title: 'Delete a message',
    description: 'Deletes one message. for_everyone (default true) removes OUR OWN message for everybody (WhatsApp allows it for about 2 days); false removes any message only from this WhatsApp. The chat is opened to do it, so it is marked as read. Deleting for everybody cannot be undone.',
    inputSchema: {
      type: 'object',
      properties: {
        account,
        chat: { type: 'string', description: 'Exact chat name (read_chat gives it as chat_id).' },
        phone: { type: 'string', description: 'The chat\'s phone number with country code.' },
        message_id: { type: 'string', minLength: 1, maxLength: 200, description: 'The message_id from read_chat.' },
        for_everyone: { type: 'boolean', default: true, description: 'true = remove it for everybody (our own message only); false = hide it only in this WhatsApp.' },
      },
      required: ['message_id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    requires: 'message_delete',
  },
  {
    name: 'get_media',
    title: 'See a photo or hear a voice note',
    description: 'Gets the photo, voice note, audio, video or document of one message (message_id from read_chat, where such messages show as [photo], [voice message] ...). A photo is shown to you as an image. A voice note or audio comes back as a transcript (speech-to-text). A video gives its preview picture, caption and length. A document is described. Read only: nothing is opened or marked as read.',
    inputSchema: {
      type: 'object',
      properties: {
        account,
        chat: { type: 'string', description: 'Exact chat name (read_chat gives it as chat_id).' },
        phone: { type: 'string', description: 'The chat\'s phone number with country code.' },
        message_id: { type: 'string', minLength: 1, maxLength: 200, description: 'The message_id from read_chat.' },
      },
      required: ['message_id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    requires: 'media_v1',
  },
  {
    name: 'send_media',
    title: 'Send a photo, video, audio or file',
    description: 'Sends a file from one account, attached the way a person does it: a photo or video (jpg, png, webp, gif, mp4, mov, 3gp) is sent as a photo/video; audio (mp3, ogg, m4a, wav), PDF and other files are sent as a file. Give the file as url (a public https link, e.g. an image a tool made) or as data (base64, small files only). Optional caption. At most 16 MB.',
    inputSchema: {
      type: 'object',
      properties: {
        account,
        phone: { type: 'string', description: 'Recipient phone number with country code.' },
        chat: { type: 'string', description: 'Exact name of an existing chat or group.' },
        url: { type: 'string', maxLength: 2000, description: 'Public https link to the file.' },
        data: { type: 'string', maxLength: 1500000, description: 'The file as base64 (small files; otherwise use url).' },
        filename: { type: 'string', maxLength: 120, description: 'File name, e.g. offer.pdf (decides the type when it is not clear).' },
        mimetype: { type: 'string', maxLength: 100, description: 'Optional, e.g. image/png.' },
        caption: { type: 'string', maxLength: 1000, description: 'Optional text under a photo or video.' },
        reply_to: { type: 'string', maxLength: 200, description: 'Optional message_id (from read_chat) to answer as a quoted reply (needs the updated app).' },
        ...videoIdArg,
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    requires: 'media_v1',
  },
  {
    name: 'send_voice',
    title: 'Send a spoken message',
    description: 'Sends spoken audio from one account: give text (turned into speech by a computer voice; languages: en, es, fr, zh, ja, ko; Urdu is not available) or url (a public https link to an audio file). It arrives as an audio file the person can play, not as a recorded voice-note bubble.',
    inputSchema: {
      type: 'object',
      properties: {
        account,
        phone: { type: 'string', description: 'Recipient phone number with country code.' },
        chat: { type: 'string', description: 'Exact name of an existing chat or group.' },
        text: { type: 'string', maxLength: 1000, description: 'What the voice should say.' },
        language: { type: 'string', enum: TTS_LANGUAGES, default: 'en', description: 'Language of the text.' },
        url: { type: 'string', maxLength: 2000, description: 'Or: a public https link to an audio file.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    requires: 'media_v1',
  },
  {
    name: 'check_unanswered',
    title: 'Check unanswered chats',
    description: 'Runs the unanswered-chats check on all accounts now (the same check as the scheduled report): customers waiting for our reply, and chats waiting for their reply. With post_to_group=true the report is also posted to the report group set in the app.',
    inputSchema: {
      type: 'object',
      properties: { post_to_group: { type: 'boolean', default: false } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'get_result',
    title: 'Get a command result',
    description: 'The result of an earlier command that was still running (its command_id was given in that answer).',
    inputSchema: {
      type: 'object',
      properties: { command_id: { type: 'string' } },
      required: ['command_id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  ...WHATSAPP_MORE_TOOLS,
  ...CREATIVE_TOOLS,
  ...MORE_TOOLS,
  ...WEB_TOOLS,
];

// Tools that work on no account (make_picture, make_video, list_videos, read_file ...): their answers belong to no
// number, so hidden numbers never apply to them.
const ACCOUNTLESS = new Set(TOOLS.filter((t) => !t.inputSchema?.properties?.account && t.name !== 'check_unanswered').map((t) => t.name));

// picture_id goes wherever a made video can go (and photo_urls take picture / video ids).
for (const t of TOOLS) {
  if (!PICTURE_ID_TOOLS.includes(t.name)) continue;
  t.inputSchema.properties = { ...t.inputSchema.properties, ...pictureIdArg };
  NEWER_ARGS[t.name] = [...(NEWER_ARGS[t.name] || []), ['picture_v1', ['picture_id']]];
  if (t.inputSchema.properties.photo_urls) t.inputSchema.properties.photo_urls.description += ' Ids from make_picture / make_video (pic_... / vid_...) work too.';
}

// How long the relay waits for the app before answering "still running" (MCP clients often give up at 60 s).
const WAIT_MS = {
  list_chats: 40000, read_chat: 35000, send_message: 45000, check_unanswered: 45000,
  react_to_message: 25000, edit_message: 45000, delete_message: 45000,
  get_media: 45000, send_media: 45000,
  ...Object.fromEntries(WEB_TOOLS.map((t) => [t.name, 45000])),
  ...Object.fromEntries(WHATSAPP_MORE_TOOLS.map((t) => [t.name, 40000])),
  ig_create_post: 50000,
  tt_upload_video: 50000,
  li_create_post: 50000,
  ...CREATIVE_WAIT_MS,
  ...MORE_WAIT_MS,
};
// These change WhatsApp: a retried call (after a client timeout) is joined to the first one, not done twice.
const DEDUPED = new Set(['send_message', 'react_to_message', 'edit_message', 'delete_message', 'send_media', ...WHATSAPP_MORE_DEDUPED, ...CREATIVE_DEDUPED]);
const DEDUP_MS = 5 * 60 * 1000; // the same message to the same chat within 5 minutes is not sent twice

const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
const pretty = (o) => JSON.stringify(o, null, 2);

function ago(date) {
  if (!date) return 'never';
  const s = Math.round((Date.now() - new Date(date).getTime()) / 1000);
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

function offline(device) {
  return text(`The app is not online (last seen ${ago(device?.lastSeen)}). Make sure WhatsApp Multi Manager is running on the PC with AI control turned on, and the PC is awake and online.`, true);
}

// ── Hidden numbers ─────────────────────────────────────────────────────────
// Every answer passes through scrub(): results that belong to a hidden number (or to an unknown one while numbers are
// hidden) are replaced by "no such account", and the app's fingerprints are taken out before Claude sees anything.

// Only the name the caller gave is repeated: the name of a hidden number the app picked by itself is never shown.
const noAccount = (name) => text(name ? `No account named "${name}".` : 'No such account (or it is not ready).', true);

function stripHashes(value) {
  if (Array.isArray(value)) return value.map(stripHashes);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) if (k !== 'account_hash' && k !== 'self_hash') out[k] = stripHashes(v);
    return out;
  }
  return value;
}

function scrub(tool, result) {
  const hashes = privateHashes();
  if (hashes.size === 0 || !result || typeof result !== 'object') return { ok: true, value: stripHashes(result) };
  const hidden = (h) => !h || hashes.has(h);
  if (tool === 'check_unanswered') {
    const keep = (items) => (Array.isArray(items) ? items.filter((i) => !hidden(i && i.account_hash)) : items);
    const before = (result.waiting_on_us?.length || 0) + (result.waiting_on_them?.length || 0);
    const out = { ...result, waiting_on_us: keep(result.waiting_on_us), waiting_on_them: keep(result.waiting_on_them), accounts: keep(result.accounts) };
    const after = (out.waiting_on_us?.length || 0) + (out.waiting_on_them?.length || 0);
    if (after !== before || !result.report_text_private_safe) delete out.report_text; // never leak through the text
    delete out.report_text_private_safe;
    return { ok: true, value: stripHashes(out) };
  }
  // A tool that works on no account answers for no number (the app sends no account_hash): nothing to hide.
  if (!ACCOUNTLESS.has(tool) && hidden(result.account_hash)) return { ok: false, account: result.account };
  return { ok: true, value: stripHashes(result) };
}

async function commandAnswer(c) {
  if (c.status === 'done') {
    const s = scrub(c.tool, c.result ?? { ok: true });
    if (!s.ok) return noAccount(c.args?.account);
    if (c.tool === 'get_media' && s.value && typeof s.value === 'object') return mediaAnswer(s.value);
    if (c.tool === 'make_video' || c.tool === 'make_picture' || c.tool === 'read_file') return filesAnswer(s.value) || text(pretty(s.value));
    if (WEB_TOOL_NAMES.has(c.tool)) return webAnswer(s.value) || text(pretty(s.value));
    return text(pretty(s.value));
  }
  if (c.status === 'error') {
    // Passed through the same check as a result: an error about a hidden number reads like a missing account.
    if (c.result && typeof c.result === 'object') {
      const s = scrub(c.tool, c.result);
      if (!s.ok) return noAccount(c.args?.account);
      return text(c.error + '\n' + pretty(s.value), true);
    }
    return text(String(c.error) + (c.result ? '\n' + pretty(stripHashes(c.result)) : ''), true);
  }
  if (c.status === 'expired') return text('The app did not pick this up in time, so it was cancelled (nothing was done).', true);
  return null;
}

/** The key that makes a retried call of a tool that changes something be joined to the first one (null: never joined). */
function dedupKeyFor(tool, args) {
  if (WEB_DEDUPED.has(tool)) {
    return sha256(JSON.stringify([tool, String(args.account || '').trim().toLowerCase(),
      ...Object.keys(args).filter((k) => k !== 'account').sort().map((k) => [k, k.endsWith('_data') ? sha256(String(args[k])) : args[k]])]));
  }
  if (!DEDUPED.has(tool) && !(tool === 'check_unanswered' && args.post_to_group)) return null;
  return sha256(JSON.stringify([
    tool,
    String(args.account || '').trim().toLowerCase(),
    String(args.phone || '').replace(/\D/g, ''),
    String(args.chat || '').trim().toLowerCase(),
    String(args.message_id || ''),
    String(args.text || '').trim(),
    String(args.emoji ?? ''),
    args.for_everyone === undefined ? '' : String(args.for_everyone),
    String(args.reply_to || ''),
    String(args.to_chat || '').trim().toLowerCase(),
    String(args.to_phone || '').replace(/\D/g, ''),
    String(args.url || ''),
    String(args.caption || ''),
    // A spoken message is the same by its words and language (text-to-speech never gives the same bytes twice).
    args.dedup_text ? '' : args.data ? sha256(String(args.data)) : '',
    String(args.dedup_text || ''),
    String(args.video_id || ''),
    String(args.picture_id || ''),
    String(args.invite_link || '').trim(),
  ]));
}

// What a command acts on (the chat, message, post or person): a newer command on the same thing means the earlier
// one is no longer the latest state, so "react 👍, remove it, react 👍" is done three times, not joined.
const TARGET_KEYS = ['phone', 'chat', 'message_id', 'to_chat', 'to_phone', 'invite_link', 'post_url', 'profile_url', 'profile', 'username', 'name', 'group_url', 'where', 'page', 'folder'];
function targetKeyFor(tool, args) {
  const keys = tool === 'tt_comment' ? [...TARGET_KEYS, 'video_url'] : TARGET_KEYS;
  return sha256(JSON.stringify([tool, String(args.account || '').trim().toLowerCase(),
    ...keys.filter((k) => args[k] !== undefined && args[k] !== null && args[k] !== '').map((k) => [k, k.endsWith('phone') ? String(args[k]).replace(/\D/g, '') : String(args[k]).trim().toLowerCase()])]));
}

/** The earlier command this call repeats (to be joined), or null. */
async function joinable(store, device, tool, args) {
  const dedupKey = dedupKeyFor(tool, args);
  if (!dedupKey) return { dedupKey: null };
  const targetKey = targetKeyFor(tool, args);
  const earlier = await store.findRecentCommand(device._id, dedupKey, new Date(Date.now() - DEDUP_MS));
  if (!earlier || earlier.status === 'error') return { dedupKey, targetKey };
  const latest = await store.latestForTarget(device._id, targetKey, new Date(Date.now() - DEDUP_MS));
  if (latest && latest._id !== earlier._id) return { dedupKey, targetKey };
  return { dedupKey, targetKey, earlier };
}

/**
 * Runs a tool on the app and waits for its answer. prepare (optional) is called only when a new command is needed
 * (not for a repeat that is joined to the first one): it returns { args } with the final arguments, or { error }.
 */
async function runOnApp(store, device, tool, args, prepare = null) {
  if (!device?.lastSeen || Date.now() - new Date(device.lastSeen).getTime() > ONLINE_WITHIN) return offline(device);
  let id = 'cmd_' + randomUUID();
  // A retried send (for example after a client timeout) is joined to the first one instead of sending twice.
  const { dedupKey, targetKey, earlier } = await joinable(store, device, tool, args);
  if (earlier) {
    id = earlier._id;
    const answer = await commandAnswer(earlier);
    if (answer) return note(answer, 'This exact request was already done a moment ago, so it was NOT done again. This is its result.');
  } else {
    if (prepare) {
      const ready = await prepare();
      if (ready.error) return text(ready.error, true);
      args = ready.args;
    }
    await store.insertCommand({ _id: id, device: device._id, tool, args, dedupKey, ...(targetKey ? { targetKey } : {}), status: 'queued', createdAt: new Date() });
  }
  const end = Date.now() + (WAIT_MS[tool] || 40000);
  while (Date.now() < end) {
    await sleep(700);
    const c = await store.getCommand(device._id, id);
    const answer = c && (await commandAnswer(c));
    if (answer) return answer;
  }
  return text(`Still running in the app. Do not send it again: call get_result with command_id "${id}" in a few seconds.`);
}

function note(result, line) {
  return { ...result, content: [{ type: 'text', text: line }, ...result.content] };
}

function status(device) {
  const online = !!device?.lastSeen && Date.now() - new Date(device.lastSeen).getTime() <= ONLINE_WITHIN;
  const snapshot = { ...(device?.snapshot || {}) };
  const hashes = privateHashes();
  if (hashes.size > 0) {
    if (!capabilities(device).has(PRIVACY_CAPABILITY)) {
      // An app too old to know about hidden numbers: show none of its numbers.
      snapshot.accounts = [];
      snapshot.note = 'Update WhatsApp Multi Manager on the PC: this version cannot be used by AI.';
    } else {
      const visible = (snapshot.accounts || []).filter((a) => !isHidden(a, hashes));
      if (snapshot.report && snapshot.report.sender_account && !visible.some((a) => a.name === snapshot.report.sender_account)) {
        snapshot.report = { ...snapshot.report, sender_account: null };
      }
      snapshot.accounts = visible;
    }
  }
  return text(pretty(stripHashes({
    app_online: online,
    last_seen: ago(device?.lastSeen),
    app_version: device?.appVersion || null,
    ...snapshot,
  })));
}

/** Refuses a command up front when numbers are hidden and the app is too old, or the named account is hidden. */
function hiddenAccountRefusal(device, args) {
  const hashes = privateHashes();
  if (hashes.size === 0) return null;
  if (!capabilities(device).has(PRIVACY_CAPABILITY)) return text('Update WhatsApp Multi Manager on the PC: this version cannot be used by AI.', true);
  const name = String(args.account || '').trim().toLowerCase();
  if (!name) return null; // the app picks the account, and hides hidden ones too; the answer is checked again
  const account = (device?.snapshot?.accounts || []).find((a) => String(a.name || '').trim().toLowerCase() === name);
  return account && isHidden(account, hashes) ? noAccount(args.account) : null;
}

/** What the app says it can do (older app versions send nothing). */
const capabilities = (device) => new Set(Array.isArray(device?.snapshot?.capabilities) ? device.snapshot.capabilities.map(String) : []);

/** The tools this app version can run: a tool marked `requires` is offered only when the app lists it. */
function toolsFor(device) {
  const caps = capabilities(device);
  return TOOLS.filter((t) => !t.requires || caps.has(t.requires)).map(({ requires, ...tool }) => tool);
}

/**
 * Checks the arguments against the tool's inputSchema before anything is queued for the app, so a bad call is
 * answered with a clear message instead of failing on the PC. Returns the problem, or null when they are fine.
 */
function validateArgs(schema, args) {
  if (!schema) return null;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return 'The arguments must be an object.';
  const props = schema.properties || {};
  for (const key of schema.required || []) {
    if (args[key] === undefined || args[key] === null) return `${key} is required.`;
  }
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined || value === null) continue;
    const spec = props[key];
    if (!spec) {
      if (schema.additionalProperties === false) return `Unknown argument "${key}".`;
      continue;
    }
    if (spec.type === 'string') {
      if (typeof value !== 'string') return `${key} must be text.`;
      if (spec.minLength !== undefined && value.length < spec.minLength) return `${key} must not be empty.`;
      if (spec.maxLength !== undefined && value.length > spec.maxLength) return `${key} is too long (${spec.maxLength} characters at most).`;
    } else if (spec.type === 'integer') {
      if (!Number.isInteger(value)) return `${key} must be a whole number.`;
      if (spec.minimum !== undefined && value < spec.minimum) return `${key} must be at least ${spec.minimum}.`;
      if (spec.maximum !== undefined && value > spec.maximum) return `${key} must be at most ${spec.maximum}.`;
    } else if (spec.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${key} must be a number.`;
      if (spec.minimum !== undefined && value < spec.minimum) return `${key} must be at least ${spec.minimum}.`;
      if (spec.maximum !== undefined && value > spec.maximum) return `${key} must be at most ${spec.maximum}.`;
    } else if (spec.type === 'boolean') {
      if (typeof value !== 'boolean') return `${key} must be true or false.`;
    } else if (spec.type === 'array') {
      if (!Array.isArray(value)) return `${key} must be a list.`;
      if (spec.minItems !== undefined && value.length < spec.minItems) return `${key} must have at least ${spec.minItems} item(s).`;
      if (spec.maxItems !== undefined && value.length > spec.maxItems) return `${key} can have at most ${spec.maxItems} items.`;
      if (spec.items?.type === 'string' && value.some((v) => typeof v !== 'string' || (spec.items.maxLength && v.length > spec.items.maxLength))) return `Every ${key} entry must be text (${spec.items.maxLength || ''} characters at most).`;
      if (spec.items?.type === 'object') {
        for (const [i, v] of value.entries()) {
          if (!v || typeof v !== 'object' || Array.isArray(v)) return `${key} ${i + 1} must be an object.`;
          const p = validateArgs(spec.items, v);
          if (p) return `${key} ${i + 1}: ${p}`;
        }
      }
    }
    if (Array.isArray(spec.enum) && !spec.enum.includes(value)) return `${key} must be one of: ${spec.enum.join(', ')}.`;
  }
  return null;
}

async function callTool(store, device, name, args) {
  args = args && typeof args === 'object' ? args : {};
  if (name !== 'get_status' && name !== 'get_result') {
    const refusal = hiddenAccountRefusal(device, args);
    if (refusal) return refusal;
  }
  switch (name) {
    case 'get_status':
      return status(device);
    case 'get_result': {
      const c = await store.getCommand(device._id, String(args.command_id || ''));
      if (!c) return text('No command with that id (results are kept for a day).', true);
      return (await commandAnswer(c)) || text(`Still ${c.status === 'queued' ? 'waiting for the app' : 'running in the app'}. Try again in a few seconds.`);
    }
    case 'send_message': {
      if (!args.text || typeof args.text !== 'string' || !args.text.trim()) return text('text is required.', true);
      if (args.text.length > 4000) return text('text is too long (4000 characters at most).', true);
      if (!!args.phone === !!args.chat) return text('Give either phone or chat (exactly one).', true);
      return runOnApp(store, device, name, args);
    }
    case 'read_chat':
    case 'react_to_message':
    case 'edit_message':
    case 'delete_message':
      if (!!args.phone === !!args.chat) return text('Give either phone or chat (exactly one).', true);
      return runOnApp(store, device, name, args);
    case 'get_media':
      if (!!args.phone === !!args.chat) return text('Give either phone or chat (exactly one).', true);
      return runOnApp(store, device, name, args);
    case 'send_media':
      if (!!args.phone === !!args.chat) return text('Give either phone or chat (exactly one).', true);
      if ([args.url, args.data, args.video_id, args.picture_id].filter(Boolean).length !== 1) return text('Give exactly one of url (a public https link), data (base64), video_id (from make_video) or picture_id (from make_picture).', true);
      if (args.video_id && creativeArgsProblem(name, args)) return text(creativeArgsProblem(name, args), true);
      if (moreArgsProblem(name, args)) return text(moreArgsProblem(name, args), true);
      if (args.url && !/^https:\/\//i.test(args.url)) return text('url must be a public https link.', true);
      return runOnApp(store, device, name, args);
    case 'send_voice': {
      if (!!args.phone === !!args.chat) return text('Give either phone or chat (exactly one).', true);
      if (!!args.text === !!args.url) return text('Give either text (to be spoken) or url (an audio file), exactly one.', true);
      const base = { account: args.account, phone: args.phone, chat: args.chat };
      if (args.url) {
        if (!/^https:\/\//i.test(args.url)) return text('url must be a public https link.', true);
        return runOnApp(store, device, 'send_media', { ...base, url: args.url });
      }
      // Sent by the app like any audio file; the same text in the same language again within minutes is not sent
      // twice (checked before the speech is made, so a repeat costs nothing).
      const language = TTS_LANGUAGES.includes(args.language) ? args.language : 'en';
      const voice = { ...base, filename: 'voice-message.mp3', mimetype: 'audio/mpeg', dedup_text: `voice:${language}:${args.text}` };
      return runOnApp(store, device, 'send_media', voice, async () => {
        const spoken = await speak(String(args.text).trim(), language);
        return spoken.error ? spoken : { args: { ...voice, data: spoken.data } };
      });
    }
    case 'list_chats':
    case 'check_unanswered':
      return runOnApp(store, device, name, args);
    default:
      if (MORE_NAMES.has(name)) {
        const problem = moreArgsProblem(name, args);
        if (problem) return text(problem, true);
        return runOnApp(store, device, name, args);
      }
      if (CREATIVE_NAMES.has(name)) {
        const problem = creativeArgsProblem(name, args) || moreArgsProblem(name, args);
        if (problem) return text(problem, true);
        if (name === 'make_video') {
          const spoken = await narrationsFor(args);
          if (spoken.error) return text(spoken.error, true);
          // A command is stored in one row (about 2 MB at most), voice-over included.
          const size = spoken.narrations.reduce((n, x) => n + x.data.length, 0);
          if (size > 1_500_000) return text('The voice-over is too long to send to the PC in one go. Shorten the narration (or split it into two videos).', true);
          return runOnApp(store, device, name, { ...args, narrations: spoken.narrations });
        }
        return runOnApp(store, device, name, args);
      }
      if (WHATSAPP_MORE_NAMES.has(name)) {
        const problem = whatsappMoreArgsProblem(name, args);
        if (problem) return text(problem, true);
        return runOnApp(store, device, name, args);
      }
      if (WEB_TOOL_NAMES.has(name)) {
        const problem = webArgsProblem(name, args);
        if (problem) return text(problem, true);
        return runOnApp(store, device, name, args);
      }
      return null;
  }
}

async function handleMessage(msg, store, deviceId) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid request' } };
  }
  const isNotification = msg.id === undefined || msg.id === null;
  const reply = (result) => (isNotification ? null : { jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => (isNotification ? null : { jsonrpc: '2.0', id: msg.id, error: { code, message } });

  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'whatsapp-multi-manager', title: 'WhatsApp Multi Manager', version: SERVER_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return reply({});
    case 'tools/list': {
      // Only the tools the app on the PC can actually run are offered, so Claude never calls one it would refuse.
      const device = await store.getDevice(deviceId);
      return reply({ tools: toolsFor(device) });
    }
    case 'tools/call': {
      const name = msg.params?.name;
      const device = await store.getDevice(deviceId);
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) return fail(-32602, `Unknown tool: ${name}`);
      if (tool.requires && !capabilities(device).has(tool.requires))
        return reply(text(`The app on the PC is an older version that does not have "${name}" yet. Update WhatsApp Multi Manager on the PC; everything else keeps working.`, true));
      const args = msg.params?.arguments ?? {};
      // An older app would ignore these and do something else (a plain message instead of a reply).
      for (const [capability, keys] of NEWER_ARGS[name] || []) {
        if (capabilities(device).has(capability)) continue;
        const used = keys.filter((k) => args[k] !== undefined && args[k] !== null);
        if (used.length) return reply(text(`${used.join(', ')} needs the updated WhatsApp Multi Manager on the PC. Nothing was done; leave ${used.length > 1 ? 'them' : 'it'} out, or update the app.`, true));
      }
      if (Array.isArray(args.photo_urls)) {
        // An older app would try to download "pic_..." / "vid_..." as a link.
        const ids = args.photo_urls.map(String);
        if (ids.some((u) => /^pic_/.test(u)) && !capabilities(device).has(PICTURE_V1))
          return reply(text('picture_ids in photo_urls need the updated WhatsApp Multi Manager on the PC. Nothing was done; use links, or update the app.', true));
        if (ids.some((u) => /^vid_/.test(u)) && !capabilities(device).has(VIDEO_V1))
          return reply(text('video_ids in photo_urls need the updated WhatsApp Multi Manager on the PC. Nothing was done; use links, or update the app.', true));
      }
      if ((args.reply_to || args.before_message_id) && !capabilities(device).has(WA_V2))
        return reply(text('reply_to and before_message_id need the updated WhatsApp Multi Manager on the PC (4.8 or newer). Nothing was done.', true));
      const problem = validateArgs(tool.inputSchema, args);
      if (problem) return reply(text(problem, true));
      try {
        const result = await callTool(store, device, name, args);
        return result ? reply(result) : fail(-32602, `Unknown tool: ${name}`);
      } catch (e) {
        return reply(text(`The relay failed: ${e.message}`, true));
      }
    }
    case 'resources/list':
      return reply({ resources: [] });
    case 'prompts/list':
      return reply({ prompts: [] });
    default:
      if (msg.method.startsWith('notifications/')) return null;
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

/** Marks the device "Claude is active" for 5 minutes, so the app checks for commands every 2 s. */
async function markActive(store, deviceId) {
  const device = await store.getDevice(deviceId);
  const soon = Date.now() + 4 * 60 * 1000;
  if (device && (!device.activeUntil || new Date(device.activeUntil).getTime() < soon)) {
    await store.saveDevice(deviceId, { activeUntil: new Date(Date.now() + 5 * 60 * 1000) });
  }
}

export async function handleMcp(request, store, deviceId) {
  if (request.method === 'GET') {
    // No server-to-client stream: this server only answers requests.
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST', 'Access-Control-Allow-Origin': '*' } });
  }
  if (request.method === 'DELETE') return new Response(null, { status: 405, headers: { Allow: 'POST', 'Access-Control-Allow-Origin': '*' } });

  const body = await readBody(request, bodyLimitFor('/mcp'));
  if (body === null || typeof body !== 'object') {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }
  await markActive(store, deviceId);
  const batch = Array.isArray(body);
  const replies = (await Promise.all((batch ? body : [body]).map((m) => handleMessage(m, store, deviceId)))).filter(Boolean);
  if (replies.length === 0) return new Response(null, { status: 202, headers: { 'Access-Control-Allow-Origin': '*' } });
  return json(batch ? replies : replies[0]);
}
