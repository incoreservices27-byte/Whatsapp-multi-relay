// Facebook tools (fb_*). Each one is done by the app in the Facebook account's own window, like a person: it opens
// pages, reads them, and clicks / types with real mouse and keyboard input. Offered only when the app says it can
// ("facebook_v1"). Reading is always allowed; changes need "Allow sending messages" in the app.

const account = {
  type: 'string',
  description: 'The Facebook account to use, by its name in the app (get_status lists accounts with platform "facebook"). Case-insensitive. May be left out when only one Facebook account is connected.',
};
const screenshot = { type: 'boolean', default: false, description: 'Also return a picture of the window after the action.' };
const READ = { readOnlyHint: true, openWorldHint: true };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };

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

const tool = (name, title, description, properties, required, annotations) => ({
  name, title, description,
  inputSchema: { type: 'object', properties: { account, ...properties }, ...(required.length ? { required } : {}), additionalProperties: false },
  annotations,
  requires: FACEBOOK_CAPABILITY,
});

export const FACEBOOK_TOOLS = [
  // ── Looking and doing anything ──
  tool('fb_look', 'Facebook: look at the page',
    'What the Facebook window shows now: address, title, the visible text, and every button / link / text box with a number (use the number with fb_click or fb_type). If a popup is open, only the popup is listed. screenshot=true adds a picture of the window.',
    { screenshot, max_chars: { type: 'integer', minimum: 500, maximum: 20000, default: 4000 }, max_elements: { type: 'integer', minimum: 10, maximum: 400, default: 150 } }, [], READ),
  tool('fb_screenshot', 'Facebook: picture of the window', 'A picture of what the Facebook window shows now.', {}, [], READ),
  tool('fb_open', 'Facebook: open a page',
    'Opens a facebook.com or messenger.com address (or a path such as /messages, /notifications, /groups/feed, /marketplace, /me) in the account\'s window and returns what it shows.',
    { url: { type: 'string', minLength: 1, maxLength: 1000 }, screenshot }, ['url'], READ),
  tool('fb_back', 'Facebook: go back', 'Goes back to the previous page, like the browser\'s Back button.', { screenshot }, [], READ),
  tool('fb_scroll', 'Facebook: scroll', 'Scrolls the page down (positive pages) or up (negative) to load more, then returns what it shows.',
    { pages: { type: 'integer', minimum: -10, maximum: 10, default: 1 }, screenshot }, [], READ),
  tool('fb_click', 'Facebook: click',
    'Clicks an element with the real mouse: target is its number from fb_look, or its text / label (e.g. "Like", "See more", "Message"). Returns what the page shows after. Needs "Allow sending messages".',
    { target: { type: ['string', 'integer'], description: 'Element number from fb_look, or the button\'s / link\'s text.' }, wait_seconds: { type: 'integer', minimum: 0, maximum: 15, default: 2 }, screenshot }, ['target'], WRITE),
  tool('fb_type', 'Facebook: type text',
    'Types text with the real keyboard. target (number from fb_look, or the box\'s label like "Write a comment") is clicked first; without it the text goes to the box that has the cursor. Line breaks never send. press_enter=true presses Enter at the end (sends a comment / message). clear=true empties the box first. Needs "Allow sending messages".',
    { text: { type: 'string', minLength: 1, maxLength: 8000 }, target: { type: ['string', 'integer'] }, press_enter: { type: 'boolean', default: false }, clear: { type: 'boolean', default: false }, screenshot }, ['text'], WRITE),
  tool('fb_press_key', 'Facebook: press a key',
    'Presses one key: Enter, Escape (closes popups), Tab, Backspace, Delete, ArrowUp/Down/Left/Right, PageUp/PageDown, Home, End, Space. Keys other than Escape / Tab / arrows / paging need "Allow sending messages".',
    { key: { type: 'string', minLength: 1, maxLength: 20 }, screenshot }, ['key'], WRITE),

  // ── Messenger ──
  tool('fb_list_chats', 'Facebook: Messenger chats', 'Lists the Messenger chats (name, last message, unread, url) of the account.',
    { limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 }, search: { type: 'string', maxLength: 100 }, unread_only: { type: 'boolean', default: false } }, [], READ),
  tool('fb_read_chat', 'Facebook: read a Messenger chat',
    'Reads the latest messages of one Messenger chat (from = "us" or "them"). chat = the name as fb_list_chats shows it, the chat\'s url, or the person\'s profile url. Opening it marks it as read (as when a person opens it).',
    { chat: { type: 'string', minLength: 1, maxLength: 500 }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, ['chat'], READ),
  tool('fb_send_message', 'Facebook: send a Messenger message',
    'Sends a REAL Messenger message as this account. chat = name from fb_list_chats, the chat\'s url, or a profile url (starts a new chat). Optional photo (photo_url: public https link; or photo_data: base64). Needs "Allow sending messages"; counts toward the daily limit.',
    { chat: { type: 'string', minLength: 1, maxLength: 500 }, text: { type: 'string', maxLength: 4000 }, photo_url: { type: 'string', maxLength: 2000 }, photo_data: { type: 'string' }, filename: { type: 'string', maxLength: 200 }, mimetype: { type: 'string', maxLength: 100 } }, ['chat'], WRITE),

  // ── Posts ──
  tool('fb_feed', 'Facebook: read posts',
    'Reads posts (author, text, url, comment count) from the news feed, or from a profile, Page or group when url is given. scroll = how many screens to load first.',
    { url: { type: 'string', maxLength: 1000 }, limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 }, scroll: { type: 'integer', minimum: 0, maximum: 8, default: 1 } }, [], READ),
  tool('fb_read_post', 'Facebook: read a post and its comments', 'Opens one post (its url from fb_feed / fb_search / fb_notifications) and reads it with its comments.',
    { url: { type: 'string', minLength: 1, maxLength: 1000 }, comments: { type: 'integer', minimum: 0, maximum: 100, default: 30 } }, ['url'], READ),
  tool('fb_create_post', 'Facebook: create a post',
    'Publishes a REAL post as this account (or as the Page it is switched to): on its own timeline, or where = the url of a Page or group. Optional photo (photo_url / photo_data). Needs "Allow sending messages"; counts toward the daily limit.',
    { text: { type: 'string', maxLength: 8000 }, where: { type: 'string', maxLength: 1000 }, photo_url: { type: 'string', maxLength: 2000 }, photo_data: { type: 'string' }, filename: { type: 'string', maxLength: 200 }, mimetype: { type: 'string', maxLength: 100 } }, [], WRITE),
  tool('fb_comment', 'Facebook: comment on a post',
    'Writes a REAL comment on a post (post_url), or a reply to one of its comments (reply_to = some words of that comment, or its author\'s name). Needs "Allow sending messages"; counts toward the daily limit.',
    { post_url: { type: 'string', minLength: 1, maxLength: 1000 }, text: { type: 'string', minLength: 1, maxLength: 8000 }, reply_to: { type: 'string', maxLength: 200 } }, ['post_url', 'text'], WRITE),
  tool('fb_react', 'Facebook: react to a post', 'Gives a reaction to a post: like, love, care, haha, wow, sad or angry. Needs "Allow sending messages".',
    { post_url: { type: 'string', minLength: 1, maxLength: 1000 }, reaction: { type: 'string', enum: ['like', 'love', 'care', 'haha', 'wow', 'sad', 'angry'], default: 'like' } }, ['post_url'], WRITE),

  // ── Search, notifications, friends, Pages ──
  tool('fb_search', 'Facebook: search', 'Searches Facebook. type: top, people, pages, groups, posts, videos, events or marketplace. Returns names, urls and a short text for each result.',
    { query: { type: 'string', minLength: 1, maxLength: 200 }, type: { type: 'string', enum: ['top', 'people', 'pages', 'groups', 'posts', 'videos', 'events', 'marketplace'], default: 'top' }, limit: { type: 'integer', minimum: 1, maximum: 40, default: 15 } }, ['query'], READ),
  tool('fb_notifications', 'Facebook: notifications', 'Reads the account\'s notifications (text, url, unread).',
    { limit: { type: 'integer', minimum: 1, maximum: 60, default: 20 } }, [], READ),
  tool('fb_friend_requests', 'Facebook: friend requests', 'Lists the friend requests the account has received.',
    { limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, [], READ),
  tool('fb_respond_friend_request', 'Facebook: confirm or delete a friend request', 'Confirms or deletes one received friend request (name as fb_friend_requests shows it). Needs "Allow sending messages".',
    { name: { type: 'string', minLength: 1, maxLength: 200 }, action: { type: 'string', enum: ['confirm', 'delete'], default: 'confirm' } }, ['name'], WRITE),
  tool('fb_add_friend', 'Facebook: send a friend request', 'Sends a friend request to one person (profile_url from fb_search). Needs "Allow sending messages".',
    { profile_url: { type: 'string', minLength: 1, maxLength: 1000 } }, ['profile_url'], WRITE),
  tool('fb_switch_profile', 'Facebook: switch profile / Page',
    'Switches the account to one of its Pages or profiles (by name, as in Facebook\'s account menu), so posts, comments and Messenger are done as that Page. Switch back with the personal profile\'s name. Needs "Allow sending messages".',
    { to: { type: 'string', minLength: 1, maxLength: 200 } }, ['to'], WRITE),
];

export const FACEBOOK_TOOL_NAMES = new Set(FACEBOOK_TOOLS.map((t) => t.name));

/** How long the relay waits for each Facebook tool before answering "still running". */
export const FACEBOOK_WAIT_MS = Object.fromEntries(FACEBOOK_TOOLS.map((t) => [t.name, 45000]));

/** These change Facebook: a retried call within minutes is joined to the first one, not done twice. */
export const FACEBOOK_DEDUPED = new Set(['fb_send_message', 'fb_create_post', 'fb_comment', 'fb_react', 'fb_add_friend', 'fb_respond_friend_request']);

/** Checks before a Facebook command is queued. Returns the problem, or null. */
export function facebookArgsProblem(name, args) {
  const httpsOnly = (u) => !u || /^https:\/\//i.test(u);
  if ((name === 'fb_send_message' || name === 'fb_create_post')) {
    if (args.photo_url && args.photo_data) return 'Give either photo_url or photo_data, not both.';
    if (!httpsOnly(args.photo_url)) return 'photo_url must be a public https link.';
    if (!String(args.text || '').trim() && !args.photo_url && !args.photo_data) return 'text is required (or a photo).';
  }
  if (name === 'fb_click' && typeof args.target === 'string' && !args.target.trim()) return 'target must not be empty.';
  return null;
}

/** The answer for Claude: the window's picture becomes an image, everything else stays text. */
export function facebookAnswer(value) {
  if (!value || typeof value !== 'object' || !value.image_base64) return null;
  const { image_base64: data, image_mime: mime, ...rest } = value;
  return {
    content: [
      { type: 'text', text: JSON.stringify(rest, null, 2) },
      { type: 'image', data, mimeType: mime || 'image/jpeg' },
    ],
  };
}
