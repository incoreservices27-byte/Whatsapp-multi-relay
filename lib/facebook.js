// Facebook tools (fb_*). Each one is done by the app in the Facebook account's own window, like a person: it opens
// pages, reads them, and clicks / types with real mouse and keyboard input. Offered only when the app says it can
// ("facebook_v1"). Reading is always allowed; changes need "Allow sending messages" in the app.

import { READ, WRITE, toolMaker, sharedTools, photoArgs, photoProblem, photoUrlsArg, photoUrlsProblem, webAnswer } from './web-tools.js';

export const FACEBOOK_CAPABILITY = 'facebook_v1';
export const FACEBOOK_V2 = 'facebook_v2';

export const FACEBOOK_INSTRUCTIONS = `
FACEBOOK: accounts with platform "facebook" in get_status are Facebook logins (personal profiles; switch to a Page
with fb_switch_profile). The fb_* tools work in that account's window like a person would. Ready-made tools:
fb_list_chats / fb_read_chat / fb_send_message (Messenger), fb_feed / fb_read_post / fb_create_post / fb_comment /
fb_react, fb_search, fb_notifications, fb_friend_requests / fb_respond_friend_request / fb_add_friend.
For anything else use fb_look (what the page shows, with numbered buttons / links / boxes), then fb_click, fb_type,
fb_press_key, fb_scroll, fb_open, fb_back; numbers from fb_look change whenever the page changes, so look again.
Everything is done as the real person: only do what the user asked; show your wording first when it is your own
idea. Never bulk-message, bulk-comment or bulk-add friends: Facebook blocks accounts that act like bots.
Newer app: fb_message_requests / fb_respond_message_request, fb_moderate_comment (hide, unhide, delete), Meta Business
Suite tools for a Page the account manages: fb_inbox / fb_inbox_reply (Messenger, Instagram DMs and comments in one
inbox), fb_schedule_post (Facebook and / or Instagram, now or later, post or story), fb_page_insights; group admin:
fb_group_requests / fb_group_approve; fb_create_post takes photo_urls for several photos.`;

const tool = toolMaker('Facebook', FACEBOOK_CAPABILITY);
const tool2 = toolMaker('Facebook', FACEBOOK_V2);
const inboxFolder = { type: 'string', enum: ['all', 'messenger', 'instagram', 'facebook_comments', 'instagram_comments'], default: 'all', description: 'Which part of the inbox.' };
const groupArgs = {
  group_url: { type: 'string', minLength: 1, maxLength: 1000, description: 'The group\'s facebook.com/groups/... address.' },
  kind: { type: 'string', enum: ['member', 'post'], default: 'member', description: 'member = people asking to join; post = posts waiting for approval.' },
};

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
    { text: { type: 'string', maxLength: 8000 }, where: { type: 'string', maxLength: 1000 }, ...photoArgs, ...photoUrlsArg, video_id: { type: 'string', maxLength: 40, description: 'A video made with make_video (its video_id), instead of a link (needs the updated app).' } }, [], WRITE),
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

  // ── Newer app (facebook_v2) ──
  tool2('fb_message_requests', 'message requests', 'Lists Messenger message requests (people who are not friends), or the spam folder (folder=spam). Read only.',
    { folder: { type: 'string', enum: ['requests', 'spam'], default: 'requests' }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, [], READ),
  tool2('fb_respond_message_request', 'accept or delete a message request', 'Accepts a message request (it moves to the chats; the sender then sees it was read) or deletes it. chat = the exact name from fb_message_requests. Needs "Allow sending messages".',
    { chat: { type: 'string', minLength: 1, maxLength: 200 }, action: { type: 'string', enum: ['accept', 'delete'], default: 'accept' }, folder: { type: 'string', enum: ['requests', 'spam'], default: 'requests' } }, ['chat'], WRITE),
  tool2('fb_moderate_comment', 'hide, unhide or delete a comment', 'Hides (only its writer and their friends still see it), unhides or deletes one comment on a post of this account / its Page. comment = some of its words or its author\'s name; it must match exactly one comment shown. Needs "Allow sending messages". Deleting cannot be undone.',
    { post_url: { type: 'string', minLength: 1, maxLength: 1000 }, comment: { type: 'string', minLength: 2, maxLength: 200 }, action: { type: 'string', enum: ['hide', 'unhide', 'delete'] } }, ['post_url', 'comment', 'action'], { ...WRITE, destructiveHint: true }),
  tool2('fb_inbox', 'Business Suite inbox', 'Meta Business Suite\'s inbox of the Page this account manages: Messenger, Instagram DMs and comments together. Without chat: the conversations (name, last message, time, unread). With chat (exact name): that conversation\'s messages (opening it marks it read).',
    { folder: inboxFolder, chat: { type: 'string', maxLength: 200 }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, [], READ),
  tool2('fb_inbox_reply', 'reply in the Business Suite inbox', 'Sends a REAL reply as the Page in a Business Suite inbox conversation (Messenger, Instagram DM, or a comment thread). chat = the exact name from fb_inbox. Needs "Allow sending messages"; counts toward the daily limit.',
    { folder: inboxFolder, chat: { type: 'string', minLength: 1, maxLength: 200 }, text: { type: 'string', minLength: 1, maxLength: 4000 } }, ['chat', 'text'], WRITE),
  tool2('fb_schedule_post', 'schedule a post (Facebook + Instagram)',
    'Makes a REAL post with Business Suite\'s composer for the Page this account manages: to the Page and / or its Instagram account (post_to = names as the composer shows them, e.g. the Page name and the Instagram username), now or at when (the PC\'s local time, YYYY-MM-DD HH:MM, 20 min to 75 days ahead), as a post or a story (story=true needs a photo or video). Photos: photo_url / photo_data, or photo_urls for several. Needs "Allow sending messages"; counts toward the daily limit.',
    { text: { type: 'string', maxLength: 8000 }, when: { type: 'string', maxLength: 20, description: 'YYYY-MM-DD HH:MM in the PC\'s local time. Leave out to publish now.' },
      post_to: { type: 'array', items: { type: 'string', maxLength: 100 }, maxItems: 4 }, story: { type: 'boolean', default: false }, ...photoArgs, ...photoUrlsArg, video_id: { type: 'string', maxLength: 40, description: 'A video made with make_video (its video_id), instead of a link (needs the updated app).' } }, [], WRITE),
  tool2('fb_page_insights', 'Page insights', 'Reads Business Suite\'s insights of the Page this account manages (reach, visits, followers, content results ...) as the page shows them. section: overview, results, audience or content. Read only.',
    { section: { type: 'string', enum: ['overview', 'results', 'audience', 'content'], default: 'overview' }, max_chars: { type: 'integer', minimum: 1000, maximum: 20000, default: 9000 } }, [], READ),
  tool2('fb_group_requests', 'group requests', 'For a group this account administers: people asking to join (kind=member, with their answers) or posts waiting for approval (kind=post). Read only.',
    { ...groupArgs, limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, ['group_url'], READ),
  tool2('fb_group_approve', 'approve or decline in a group', 'Approves or declines one member request or pending post (the first one from that person) in a group this account administers. name = as fb_group_requests shows it. Needs "Allow sending messages".',
    { ...groupArgs, name: { type: 'string', minLength: 1, maxLength: 200 }, action: { type: 'string', enum: ['approve', 'decline'], default: 'approve' } }, ['group_url', 'name'], WRITE),
  // ── Newer app (groups_v1) ──
  toolMaker('Facebook', 'groups_v1')('fb_join_group', 'join or leave a group',
    'Joins a Facebook group (action join; a private group sends a request to its admins), cancels a pending request (cancel_request), or leaves a group (leave). group_url = its facebook.com/groups/... address (fb_search type groups finds groups). When the group asks questions before joining, the first call answers with the questions and joins nothing: ask the user, then call again with answers in the same order, and agree_rules: true only if the user agrees to the group\'s rules. Only groups the user asked for. Needs "Allow sending messages".',
    { group_url: { type: 'string', minLength: 1, maxLength: 1000 }, action: { type: 'string', enum: ['join', 'cancel_request', 'leave'], default: 'join' },
      answers: { type: 'array', items: { type: 'string', maxLength: 1000 }, maxItems: 10, description: 'Answers to the group\'s questions, in order.' },
      agree_rules: { type: 'boolean', default: false, description: 'Tick "I agree to the group rules" (only when the user agrees).' } }, ['group_url'],
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }),
];

export const FACEBOOK_TOOL_NAMES = new Set(FACEBOOK_TOOLS.map((t) => t.name));

/** How long the relay waits for each Facebook tool before answering "still running". */
export const FACEBOOK_WAIT_MS = Object.fromEntries(FACEBOOK_TOOLS.map((t) => [t.name, 45000]));

/** These change Facebook: a retried call within minutes is joined to the first one, not done twice. */
// Toggles (like, follow, react ...) are not here: the app checks their state, and "unlike → like" must not be blocked.
export const FACEBOOK_DEDUPED = new Set(['fb_send_message', 'fb_create_post', 'fb_comment', 'fb_add_friend', 'fb_respond_friend_request',
  'fb_inbox_reply', 'fb_schedule_post', 'fb_respond_message_request', 'fb_group_approve']);

/** Checks before a Facebook command is queued. Returns the problem, or null. */
export function facebookArgsProblem(name, args) {
  if (name === 'fb_send_message') {
    const p = photoProblem(args);
    if (p) return p;
    if (!String(args.text || '').trim() && !args.photo_url && !args.photo_data) return 'text is required (or a photo).';
  }
  if (name === 'fb_create_post' || name === 'fb_schedule_post') {
    const p = photoUrlsProblem(args) || photoProblem(args);
    if (p) return p;
  }
  if (name === 'fb_create_post' && !String(args.text || '').trim() && !args.photo_url && !args.photo_data && !args.photo_urls && !args.video_id && !args.picture_id) return 'text is required (or a photo / video).';
  if (name === 'fb_schedule_post') {
    const media = args.photo_url || args.photo_data || args.video_id || args.picture_id || (args.photo_urls || []).length;
    if (args.story && !media) return 'A story needs a photo or video (photo_url, photo_data or photo_urls).';
    if (!args.story && !String(args.text || '').trim() && !media) return 'text or a photo is required.';
    if (args.when && !/^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}(:\d{2})?$/.test(String(args.when).trim())) return 'when must be YYYY-MM-DD HH:MM (the PC\'s local time, 24-hour), e.g. 2026-12-24 18:30.';
  }
  if ((name === 'fb_group_requests' || name === 'fb_group_approve' || name === 'fb_join_group') && !/facebook\.com\/groups\/[^/?#]+|^\/?groups\/[^/?#]+/i.test(String(args.group_url || ''))) return 'group_url must be the group\'s facebook.com/groups/... address.';
  if (name === 'fb_click' && typeof args.target === 'string' && !args.target.trim()) return 'target must not be empty.';
  return null;
}

export const facebookAnswer = webAnswer;
