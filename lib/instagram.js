// Instagram tools (ig_*). Each one is done by the app in the Instagram account's own window (instagram.com), like a
// person: it opens pages, reads them, and clicks / types with real mouse and keyboard input. Offered only when the app
// says it can ("instagram_v1"). Reading is always allowed; changes need "Allow sending messages" in the app.

import { READ, WRITE, toolMaker, sharedTools, photoArgs, photoProblem, webAnswer } from './web-tools.js';

export const INSTAGRAM_CAPABILITY = 'instagram_v1';

export const INSTAGRAM_INSTRUCTIONS = `
INSTAGRAM: accounts with platform "instagram" are Instagram logins (switch between the logins Instagram itself keeps
with ig_switch_account). Ready-made tools: ig_list_chats / ig_read_chat / ig_send_message (Direct), ig_feed,
ig_profile, ig_read_post, ig_create_post, ig_comment, ig_like, ig_save_post, ig_follow, ig_search,
ig_notifications, ig_follow_requests / ig_respond_follow_request, ig_stories, ig_switch_account. For anything else use
ig_look then ig_click / ig_type / ig_press_key / ig_scroll / ig_open / ig_back. Same rules as Facebook: only what
the user asked, never bulk follows / likes / comments / messages (Instagram blocks accounts that act like bots).`;

const tool = toolMaker('Instagram', INSTAGRAM_CAPABILITY);
const username = { type: 'string', minLength: 1, maxLength: 200, description: 'The username (e.g. "incoreservices" or "@incoreservices") or the profile\'s instagram.com address.' };
const postUrl = { type: 'string', minLength: 1, maxLength: 1000, description: 'The post\'s or reel\'s instagram.com address (ig_feed / ig_profile / ig_search give it).' };

export const INSTAGRAM_TOOLS = [
  ...sharedTools('ig', 'Instagram', INSTAGRAM_CAPABILITY, '/direct/inbox/, /explore/, /reels/, /accounts/edit/, /<username>/'),

  // ── Direct messages ──
  tool('ig_list_chats', 'Direct chats', 'Lists the Direct message chats (name, last message, unread). folder: primary (default), general, or requests (message requests from people you do not follow).',
    { folder: { type: 'string', enum: ['primary', 'general', 'requests'], default: 'primary' }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 }, search: { type: 'string', maxLength: 100 }, unread_only: { type: 'boolean', default: false } }, [], READ),
  tool('ig_read_chat', 'read a Direct chat',
    'Reads the latest messages of one Direct chat (from = "us" or "them"). chat = the exact name as ig_list_chats shows it, the chat\'s url, or a @username. Opening it marks it as seen (as when a person opens it).',
    { chat: { type: 'string', minLength: 1, maxLength: 500 }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, ['chat'], READ),
  tool('ig_send_message', 'send a Direct message',
    'Sends a REAL Direct message as this account. chat = the exact name from ig_list_chats, the chat\'s url, or a @username (starts a chat through their profile\'s Message button). Optional photo. Needs "Allow sending messages"; counts toward the daily limit.',
    { chat: { type: 'string', minLength: 1, maxLength: 500 }, text: { type: 'string', maxLength: 4000 }, ...photoArgs }, ['chat'], WRITE),

  // ── Posts and profiles ──
  tool('ig_feed', 'read the home feed', 'Reads posts from the home feed (author, caption, url, likes, comments, time, video or not, sponsored). scroll = how many screens to load first.',
    { limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 }, scroll: { type: 'integer', minimum: 0, maximum: 8, default: 1 } }, [], READ),
  tool('ig_profile', 'read a profile', 'Opens a profile: posts / followers / following counts, bio, whether this account follows it, private or not, and the addresses of its recent posts and reels.',
    { username, limit: { type: 'integer', minimum: 1, maximum: 30, default: 12 } }, ['username'], READ),
  tool('ig_read_post', 'read a post and its comments', 'Opens one post or reel: author, caption, likes, time, and the comments shown (author + text). ig_screenshot after it shows the photo.',
    { url: postUrl, comments: { type: 'integer', minimum: 0, maximum: 100, default: 30 } }, ['url'], READ),
  tool('ig_create_post', 'create a post',
    'Publishes a REAL post (a photo, or a video which Instagram shares as a reel) with an optional caption, as this account. photo_url or photo_data is required. Needs "Allow sending messages"; counts toward the daily limit.',
    { text: { type: 'string', maxLength: 2200, description: 'The caption (hashtags and @mentions work).' }, ...photoArgs }, [], WRITE),
  tool('ig_comment', 'comment on a post',
    'Writes a REAL comment on a post (post_url), or a reply to one of its comments (reply_to = some words of that comment, or its author\'s username). Needs "Allow sending messages"; counts toward the daily limit.',
    { post_url: postUrl, text: { type: 'string', minLength: 1, maxLength: 2200 }, reply_to: { type: 'string', maxLength: 200 } }, ['post_url', 'text'], WRITE),
  tool('ig_like', 'like a post', 'Likes a post (or removes the like with unlike=true). Needs "Allow sending messages".',
    { post_url: postUrl, unlike: { type: 'boolean', default: false } }, ['post_url'], WRITE),
  tool('ig_save_post', 'save a post', 'Saves a post to this account\'s saved items (or removes it with unsave=true). Needs "Allow sending messages".',
    { post_url: postUrl, unsave: { type: 'boolean', default: false } }, ['post_url'], WRITE),
  tool('ig_follow', 'follow / unfollow', 'Follows an account (or unfollows with unfollow=true; a private account gets a follow request). Needs "Allow sending messages".',
    { username, unfollow: { type: 'boolean', default: false } }, ['username'], WRITE),

  // ── Finding things ──
  tool('ig_search', 'search', 'Searches Instagram for accounts, hashtags and places (as the Search panel shows them). A query starting with # returns that hashtag\'s posts (links + descriptions; open one with ig_read_post).',
    { query: { type: 'string', minLength: 1, maxLength: 100 }, limit: { type: 'integer', minimum: 1, maximum: 40, default: 15 } }, ['query'], READ),
  tool('ig_notifications', 'notifications', 'Reads the account\'s notifications (likes, comments, follows, mentions) with links.',
    { limit: { type: 'integer', minimum: 1, maximum: 60, default: 20 } }, [], READ),
  tool('ig_follow_requests', 'follow requests', 'Lists the follow requests a private account has received.',
    { limit: { type: 'integer', minimum: 1, maximum: 60, default: 30 } }, [], READ),
  tool('ig_respond_follow_request', 'confirm or delete a follow request', 'Confirms or deletes one follow request (username as ig_follow_requests shows it). Needs "Allow sending messages".',
    { username, action: { type: 'string', enum: ['confirm', 'delete'], default: 'confirm' } }, ['username'], WRITE),
  tool('ig_stories', 'who has stories', 'Lists the accounts in the stories tray and whether each story was already seen, without opening (watching) any.',
    { limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, [], READ),
  tool('ig_switch_account', 'switch account', 'Switches to another Instagram account that is already added to this login (Instagram\'s own "Switch accounts"); the username must match exactly, and the answer says whether the switch was confirmed. Needs "Allow sending messages".',
    { to: { type: 'string', minLength: 1, maxLength: 200, description: 'The username to switch to.' } }, ['to'], WRITE),
];

// Toggles (like, follow, react ...) are not here: the app checks their state, and "unlike → like" must not be blocked.
export const INSTAGRAM_DEDUPED = new Set(['ig_send_message', 'ig_create_post', 'ig_comment', 'ig_respond_follow_request']);

/** Checks before an Instagram command is queued. Returns the problem, or null. */
export function instagramArgsProblem(name, args) {
  if (name === 'ig_send_message') {
    const p = photoProblem(args);
    if (p) return p;
    if (!String(args.text || '').trim() && !args.photo_url && !args.photo_data) return 'text is required (or a photo).';
  }
  if (name === 'ig_create_post') return photoProblem(args, true);
  if (name === 'ig_click' && typeof args.target === 'string' && !args.target.trim()) return 'target must not be empty.';
  return null;
}

export const instagramAnswer = webAnswer;
