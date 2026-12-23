// TikTok tools (tt_*). Each one is done by the app in the TikTok account's own window (tiktok.com), like a person: it
// opens pages, reads them, and clicks / types with real mouse and keyboard input. Offered only when the app says it can
// ("tiktok_v1"). Reading is always allowed; changes need "Allow sending messages" in the app.

import { READ, WRITE, toolMaker, sharedTools } from './web-tools.js';

export const TIKTOK_CAPABILITY = 'tiktok_v1';

export const TIKTOK_INSTRUCTIONS = `
TIKTOK: accounts with platform "tiktok" are TikTok logins. Ready-made tools: tt_list_chats / tt_read_chat /
tt_send_message (messages), tt_feed (For You / Following / Friends / Explore), tt_profile, tt_read_video, tt_my_videos,
tt_upload_video, tt_comment (or reply), tt_like, tt_save_video (Favorites), tt_follow, tt_search, tt_notifications,
tt_switch_account. For anything else use tt_look then tt_click / tt_type / tt_press_key / tt_scroll / tt_open / tt_back.
Same rules as Facebook: only what the user asked, never bulk follows / likes / comments / messages (TikTok bans
accounts that act like bots).`;

const tool = toolMaker('TikTok', TIKTOK_CAPABILITY);
const username = { type: 'string', minLength: 1, maxLength: 200, description: 'The username (e.g. "incoreservices" or "@incoreservices") or the profile\'s tiktok.com address.' };
const videoUrl = { type: 'string', minLength: 1, maxLength: 1000, description: 'The video\'s tiktok.com address (https://www.tiktok.com/@user/video/123...; tt_feed / tt_profile / tt_search give it).' };

export const TIKTOK_TOOLS = [
  ...sharedTools('tt', 'TikTok', TIKTOK_CAPABILITY, '/messages, /foryou, /following, /explore, /@username, /tiktokstudio/content'),

  // ── Messages ──
  tool('tt_list_chats', 'message chats', 'Lists the conversations on TikTok\'s Messages page (name, last message, unread).',
    { limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 }, search: { type: 'string', maxLength: 100 }, unread_only: { type: 'boolean', default: false } }, [], READ),
  tool('tt_read_chat', 'read a chat', 'Reads the latest messages of one conversation (from = "us" or "them"). chat = the exact name as tt_list_chats shows it, or a @username.',
    { chat: { type: 'string', minLength: 1, maxLength: 300 }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, ['chat'], READ),
  tool('tt_send_message', 'send a message',
    'Sends a REAL TikTok message as this account. chat = the exact name from tt_list_chats, or a @username (TikTok lets you message only some accounts, e.g. friends who follow each other). Needs "Allow sending messages"; counts toward the daily limit.',
    { chat: { type: 'string', minLength: 1, maxLength: 300 }, text: { type: 'string', minLength: 1, maxLength: 4000 } }, ['chat', 'text'], WRITE),

  // ── Videos and profiles ──
  tool('tt_feed', 'read the feed', 'Reads videos from a feed: author, caption, url, likes, comments, saves, shares, sound. feed: foryou (default), following, friends or explore.',
    { feed: { type: 'string', enum: ['foryou', 'following', 'friends', 'explore'], default: 'foryou' }, limit: { type: 'integer', minimum: 1, maximum: 30, default: 8 }, scroll: { type: 'integer', minimum: 0, maximum: 8, default: 0 } }, [], READ),
  tool('tt_profile', 'read a profile', 'Opens a profile: name, followers / following / likes, bio, link, whether this account follows it, private or not, and its recent videos with views. Without username: this account\'s own profile.',
    { username, limit: { type: 'integer', minimum: 1, maximum: 30, default: 12 } }, [], READ),
  tool('tt_read_video', 'read a video and its comments', 'Opens one video: author, caption, date, likes, comments, saves, shares, sound, and the comments shown. tt_screenshot after it shows the picture.',
    { url: videoUrl, comments: { type: 'integer', minimum: 0, maximum: 100, default: 20 } }, ['url'], READ),
  tool('tt_my_videos', 'my videos and their numbers', 'Lists this account\'s own videos as TikTok Studio shows them: each row\'s text (views, likes, comments, date, who can watch, as Studio words it) and the video\'s url when shown.',
    { limit: { type: 'integer', minimum: 1, maximum: 60, default: 20 } }, [], READ),
  tool('tt_upload_video', 'post a video',
    'Publishes a REAL video on this TikTok account through TikTok Studio, with a caption (hashtags work; @mentions are typed as plain text and may not tag the person). video_url (public https link to an .mp4 / .mov / .webm, up to 250 MB) or video_data is required. Uploading can take minutes: if the answer is "still working", ask get_result later. Needs "Allow sending messages"; counts toward the daily limit.',
    {
      text: { type: 'string', maxLength: 4000, description: 'The caption.' },
      video_url: { type: 'string', maxLength: 2000, description: 'A public https link to the video file.' },
      video_data: { type: 'string', description: 'The video as base64 (small files only).' },
      filename: { type: 'string', maxLength: 200 }, mimetype: { type: 'string', maxLength: 100 },
    }, [], WRITE),
  tool('tt_comment', 'comment on a video',
    'Writes a REAL comment on a video (video_url), or a reply to one of its comments (reply_to = some words of that comment, or its author\'s username). TikTok comments are 150 characters at most. Needs "Allow sending messages"; counts toward the daily limit.',
    { video_url: videoUrl, text: { type: 'string', minLength: 1, maxLength: 150 }, reply_to: { type: 'string', maxLength: 200 } }, ['video_url', 'text'], WRITE),
  tool('tt_like', 'like a video', 'Likes a video (or removes the like with unlike=true). Needs "Allow sending messages".',
    { video_url: videoUrl, unlike: { type: 'boolean', default: false } }, ['video_url'], WRITE),
  tool('tt_save_video', 'add to Favorites', 'Adds a video to this account\'s Favorites (or removes it with unsave=true). Needs "Allow sending messages".',
    { video_url: videoUrl, unsave: { type: 'boolean', default: false } }, ['video_url'], WRITE),
  tool('tt_follow', 'follow / unfollow', 'Follows an account (or unfollows with unfollow=true). Needs "Allow sending messages".',
    { username, unfollow: { type: 'boolean', default: false } }, ['username'], WRITE),

  // ── Finding things ──
  tool('tt_search', 'search', 'Searches TikTok: type top (default: accounts and videos), users, or videos. A #hashtag works as the query.',
    { query: { type: 'string', minLength: 1, maxLength: 100 }, type: { type: 'string', enum: ['top', 'users', 'videos'], default: 'top' }, limit: { type: 'integer', minimum: 1, maximum: 40, default: 15 } }, ['query'], READ),
  tool('tt_notifications', 'notifications', 'Reads the account\'s notifications (Activity / Inbox): likes, comments, mentions, followers. filter: all (default), likes, comments, mentions or followers.',
    { filter: { type: 'string', enum: ['all', 'likes', 'comments', 'mentions', 'followers'], default: 'all' }, limit: { type: 'integer', minimum: 1, maximum: 60, default: 20 } }, [], READ),
  tool('tt_switch_account', 'switch account', 'Switches to another TikTok account that is already added to this login (TikTok\'s own "Switch account"); the username must match exactly, and the answer says whether the switch was confirmed. Needs "Allow sending messages".',
    { to: { type: 'string', minLength: 1, maxLength: 200, description: 'The username to switch to.' } }, ['to'], WRITE),
];

// Toggles (like, follow, react ...) are not here: the app checks their state, and "unlike → like" must not be blocked.
export const TIKTOK_DEDUPED = new Set(['tt_send_message', 'tt_upload_video', 'tt_comment']);

/** Checks before a TikTok command is queued. Returns the problem, or null. */
export function tiktokArgsProblem(name, args) {
  if (name === 'tt_upload_video') {
    if (args.video_url && args.video_data) return 'Give either video_url or video_data, not both.';
    if (!args.video_url && !args.video_data) return 'A video is required: give video_url (public https link) or video_data (base64).';
    if (args.video_url && !/^https:\/\//i.test(args.video_url)) return 'video_url must be a public https link.';
  }
  if (name === 'tt_click' && typeof args.target === 'string' && !args.target.trim()) return 'target must not be empty.';
  return null;
}
