// Facebook tools (fb_*). Each one is done by the app in the Facebook account's own window, like a person: it opens
// pages, reads them, and clicks / types with real mouse and keyboard input. Offered only when the app says it can
// ("facebook_v1"). Reading is always allowed; changes need "Allow sending messages" in the app.

import { READ, WRITE, toolMaker, sharedTools, photoArgs, photoProblem, webAnswer } from './web-tools.js';

export const FACEBOOK_CAPABILITY = 'facebook_v1';

export const FACEBOOK_INSTRUCTIONS = `
FACEBOOK: accounts with platform "facebook" in get_status are Facebook logins (personal profiles; switch to a Page
with fb_switch_profile). The fb_* tools work in that account's window like a person would. Ready-made tools:
fb_list_chats / fb_read_chat / fb_send_message (Messenger), fb_feed / fb_read_post / fb_create_post / fb_comment /
fb_react, fb_search, fb_notifications, fb_friend_requests / fb_respond_friend_request / fb_add_friend.
For anything else use fb_look (what the page shows, with numbered buttons / links / boxes), then fb_click, fb_type,
fb_press_key, fb_scroll, fb_open, fb_back; numbers from fb_look change whenever the page changes, so look again.
Everything is done as the real person: only do what the user asked; show your wording first when it is your own
idea. Never bulk-message, bulk-comment or bulk-add friends: Facebook blocks accounts that act like bots.`;

const tool = toolMaker('Facebook', FACEBOOK_CAPABILITY);

export const FACEBOOK_TOOLS = [
  ...sharedTools('fb', 'Facebook', FACEBOOK_CAPABILITY, '/messages, /notifications, /groups/feed, /marketplace, /me'),

  // ── Messenger ──
  tool('fb_list_chats', 'Messenger chats', 'Lists the Messenger chats (name, last message, unread, url) of the account.',
    { limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 }, search: { type: 'string', maxLength: 100 }, unread_only: { type: 'boolean', default: false } }, [], READ),
  tool('fb_read_chat', 'read a Messenger chat',
    'Reads the latest messages of one Messenger chat (from = "us" or "them"). chat = the exact name as fb_list_chats shows it, the chat\'s url, or the person\'s profile url. Opening it marks it as read (as when a person opens it).',
    { chat: { type: 'string', minLength: 1, maxLength: 500 }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, ['chat'], READ),
  tool('fb_send_message', 'send a Messenger message',
    'Sends a REAL Messenger message as this account. chat = the exact name from fb_list_chats, the chat\'s url, or a profile url (starts a new chat). Optional photo (photo_url: public https link; or photo_data: base64). Needs "Allow sending messages"; counts toward the daily limit.',
    { chat: { type: 'string', minLength: 1, maxLength: 500 }, text: { type: 'string', maxLength: 4000 }, ...photoArgs }, ['chat'], WRITE),

  // ── Posts ──
  tool('fb_feed', 'read posts',
    'Reads posts (author, text, url, comment count) from the news feed, or from a profile, Page or group when url is given. scroll = how many screens to load first.',
    { url: { type: 'string', maxLength: 1000 }, limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 }, scroll: { type: 'integer', minimum: 0, maximum: 8, default: 1 } }, [], READ),
  tool('fb_read_post', 'read a post and its comments', 'Opens one post (its url from fb_feed / fb_search / fb_notifications) and reads it with its comments.',
    { url: { type: 'string', minLength: 1, maxLength: 1000 }, comments: { type: 'integer', minimum: 0, maximum: 100, default: 30 } }, ['url'], READ),
  tool('fb_create_post', 'create a post',
    'Publishes a REAL post as this account (or as the Page it is switched to): on its own timeline, or where = the url of a Page or group. Optional photo (photo_url / photo_data). Needs "Allow sending messages"; counts toward the daily limit.',
    { text: { type: 'string', maxLength: 8000 }, where: { type: 'string', maxLength: 1000 }, ...photoArgs }, [], WRITE),
  tool('fb_comment', 'comment on a post',
    'Writes a REAL comment on a post (post_url), or a reply to one of its comments (reply_to = some words of that comment, or its author\'s name). Needs "Allow sending messages"; counts toward the daily limit.',
    { post_url: { type: 'string', minLength: 1, maxLength: 1000 }, text: { type: 'string', minLength: 1, maxLength: 8000 }, reply_to: { type: 'string', maxLength: 200 } }, ['post_url', 'text'], WRITE),
  tool('fb_react', 'react to a post', 'Gives a reaction to a post: like, love, care, haha, wow, sad or angry (changes an earlier reaction), or takes it away with remove=true. Needs "Allow sending messages".',
    { post_url: { type: 'string', minLength: 1, maxLength: 1000 }, reaction: { type: 'string', enum: ['like', 'love', 'care', 'haha', 'wow', 'sad', 'angry'], default: 'like' }, remove: { type: 'boolean', default: false } }, ['post_url'], WRITE),

  // ── Search, notifications, friends, Pages ──
  tool('fb_search', 'search', 'Searches Facebook. type: top, people, pages, groups, posts, videos, events or marketplace. Returns names, urls and a short text for each result.',
    { query: { type: 'string', minLength: 1, maxLength: 200 }, type: { type: 'string', enum: ['top', 'people', 'pages', 'groups', 'posts', 'videos', 'events', 'marketplace'], default: 'top' }, limit: { type: 'integer', minimum: 1, maximum: 40, default: 15 } }, ['query'], READ),
  tool('fb_notifications', 'notifications', 'Reads the account\'s notifications (text, url, unread).',
    { limit: { type: 'integer', minimum: 1, maximum: 60, default: 20 } }, [], READ),
  tool('fb_friend_requests', 'friend requests', 'Lists the friend requests the account has received.',
    { limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, [], READ),
  tool('fb_respond_friend_request', 'confirm or delete a friend request', 'Confirms or deletes one received friend request (name as fb_friend_requests shows it). Needs "Allow sending messages".',
    { name: { type: 'string', minLength: 1, maxLength: 200 }, action: { type: 'string', enum: ['confirm', 'delete'], default: 'confirm' } }, ['name'], WRITE),
  tool('fb_add_friend', 'send a friend request', 'Sends a friend request to one person (profile_url from fb_search). Needs "Allow sending messages".',
    { profile_url: { type: 'string', minLength: 1, maxLength: 1000 } }, ['profile_url'], WRITE),
  tool('fb_switch_profile', 'switch profile / Page',
    'Switches the account to one of its Pages or profiles (by name, as in Facebook\'s account menu), so posts, comments and Messenger are done as that Page. Switch back with the personal profile\'s name. Needs "Allow sending messages".',
    { to: { type: 'string', minLength: 1, maxLength: 200 } }, ['to'], WRITE),
];

export const FACEBOOK_TOOL_NAMES = new Set(FACEBOOK_TOOLS.map((t) => t.name));

/** How long the relay waits for each Facebook tool before answering "still running". */
export const FACEBOOK_WAIT_MS = Object.fromEntries(FACEBOOK_TOOLS.map((t) => [t.name, 45000]));

/** These change Facebook: a retried call within minutes is joined to the first one, not done twice. */
// Toggles (like, follow, react ...) are not here: the app checks their state, and "unlike → like" must not be blocked.
export const FACEBOOK_DEDUPED = new Set(['fb_send_message', 'fb_create_post', 'fb_comment', 'fb_add_friend', 'fb_respond_friend_request']);

/** Checks before a Facebook command is queued. Returns the problem, or null. */
export function facebookArgsProblem(name, args) {
  if (name === 'fb_send_message' || name === 'fb_create_post') {
    const p = photoProblem(args);
    if (p) return p;
    if (!String(args.text || '').trim() && !args.photo_url && !args.photo_data) return 'text is required (or a photo).';
  }
  if (name === 'fb_click' && typeof args.target === 'string' && !args.target.trim()) return 'target must not be empty.';
  return null;
}

export const facebookAnswer = webAnswer;
