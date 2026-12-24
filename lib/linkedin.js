// LinkedIn tools (li_*). Each one is done by the app in the LinkedIn account's own window (linkedin.com), like a
// person: it opens pages, reads them, and clicks / types with real mouse and keyboard input. Offered only when the app
// says it can ("linkedin_v1"). Reading is always allowed; changes need "Allow sending messages" in the app.

import { READ, WRITE, toolMaker, sharedTools, photoArgs, photoProblem, photoUrlsArg, photoUrlsProblem } from './web-tools.js';

export const LINKEDIN_CAPABILITY = 'linkedin_v1';
export const LINKEDIN_V2 = 'linkedin_v2';

export const LINKEDIN_INSTRUCTIONS = `
LINKEDIN: accounts with platform "linkedin" are LinkedIn logins (post as a company Page you manage with
li_create_post page=...). Ready-made tools: li_feed, li_read_post, li_create_post, li_comment, li_react, li_repost,
li_list_chats / li_read_chat / li_send_message, li_profile, li_company, li_connect, li_invitations /
li_respond_invitation, li_follow, li_search (people, companies, jobs, posts, groups), li_read_job, li_notifications.
For anything else use li_look then li_click / li_type / li_press_key / li_scroll / li_open / li_back. Same rules as
Facebook: only what the user asked; never bulk invitations / messages / comments (LinkedIn restricts accounts that do).
Newer app: li_feed from (one person's / Page's recent posts); li_create_post with photo_urls, document_url (PDF
carousel), visibility and when (scheduled); li_comment / li_react as_page; li_page_admin (a Page's dashboard,
analytics, followers, visitors, activity); li_sent_invitations / li_withdraw_invitation.`;

const tool = toolMaker('LinkedIn', LINKEDIN_CAPABILITY);
const tool2 = toolMaker('LinkedIn', LINKEDIN_V2);
const asPage = { type: 'string', maxLength: 200, description: 'Optional: do it as this company Page (its name as LinkedIn shows it; you must be its admin). Needs the updated app.' };
const postUrl = { type: 'string', minLength: 1, maxLength: 1000, description: 'The post\'s linkedin.com address (li_feed / li_search give it).' };
const profile = { type: 'string', minLength: 1, maxLength: 300, description: 'The person\'s linkedin.com/in/... address, or the name in it (e.g. "ali-khan-123").' };
const company = { type: 'string', minLength: 1, maxLength: 300, description: 'The company Page\'s linkedin.com/company/... address, or the name in it (e.g. "incore-services").' };

export const LINKEDIN_TOOLS = [
  ...sharedTools('li', 'LinkedIn', LINKEDIN_CAPABILITY, '/feed/, /messaging/, /mynetwork/, /notifications/, /in/<name>/, /jobs/'),

  // ── Posts ──
  tool('li_feed', 'read the feed', 'Reads posts from the home feed: author, headline, time, text, url, reactions, comments, reposts. Promoted posts are left out unless include_promoted=true.',
    { limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 }, scroll: { type: 'integer', minimum: 0, maximum: 8, default: 1 }, include_promoted: { type: 'boolean', default: false },
      from: { type: 'string', maxLength: 1000, description: 'Optional: only the recent posts of this person (linkedin.com/in/...) or Page (linkedin.com/company/...). Needs the updated app.' } }, [], READ),
  tool('li_read_post', 'read a post and its comments', 'Opens one post: author, text, counts and the comments shown (author + text).',
    { url: postUrl, comments: { type: 'integer', minimum: 0, maximum: 100, default: 20 } }, ['url'], READ),
  tool('li_create_post', 'create a post',
    'Publishes a REAL post (text, optionally with a photo or video) as this person, or as a company Page they manage (page = the Page\'s address). Needs "Allow sending messages"; counts toward the daily limit.',
    { text: { type: 'string', maxLength: 3000 }, page: { ...company, description: 'Optional: post as this company Page (you must be its admin).' }, ...photoArgs, ...photoUrlsArg, video_id: { type: 'string', maxLength: 40, description: 'A video made with make_video (its video_id), instead of a link (needs the updated app).' },
      document_url: { type: 'string', maxLength: 2000, description: 'A public https link to a PDF / PowerPoint / Word file, shown as a swipeable document (needs the updated app).' },
      document_title: { type: 'string', maxLength: 58 }, document_name: { type: 'string', maxLength: 200, description: 'File name, e.g. offer.pdf, when the link does not show it.' },
      visibility: { type: 'string', enum: ['anyone', 'connections'], description: 'Who can see it (personal posts; needs the updated app).' },
      when: { type: 'string', maxLength: 20, description: 'Schedule it: YYYY-MM-DD HH:MM in the PC\'s local time, minutes :00/:15/:30/:45 (needs the updated app).' } }, [], WRITE),
  tool('li_comment', 'comment on a post',
    'Writes a REAL comment on a post (post_url), or a reply to one of its comments (reply_to = some words of that comment, or its author\'s name). Needs "Allow sending messages"; counts toward the daily limit.',
    { post_url: postUrl, text: { type: 'string', minLength: 1, maxLength: 1250 }, reply_to: { type: 'string', maxLength: 200 }, as_page: asPage }, ['post_url', 'text'], WRITE),
  tool('li_react', 'react to a post', 'Reacts to a post: like (default), celebrate, support, love, insightful or funny; remove=true takes the reaction away. Needs "Allow sending messages".',
    { post_url: postUrl, reaction: { type: 'string', enum: ['like', 'celebrate', 'support', 'love', 'insightful', 'funny'], default: 'like' }, remove: { type: 'boolean', default: false }, as_page: asPage }, ['post_url'], WRITE),
  tool('li_repost', 'repost', 'Reposts a post to this person\'s network, instantly or with your own text (text). Needs "Allow sending messages"; counts toward the daily limit.',
    { post_url: postUrl, text: { type: 'string', maxLength: 3000 } }, ['post_url'], WRITE),

  // ── Messaging ──
  tool('li_list_chats', 'message chats', 'Lists the conversations on LinkedIn Messaging (name, last message, time, unread, url).',
    { limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 }, search: { type: 'string', maxLength: 100 }, unread_only: { type: 'boolean', default: false } }, [], READ),
  tool('li_read_chat', 'read a chat', 'Reads the latest messages of one conversation (from = "us" or "them", sender, time). chat = the exact name as li_list_chats shows it, the chat\'s url, or the person\'s profile address.',
    { chat: { type: 'string', minLength: 1, maxLength: 500 }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, ['chat'], READ),
  tool('li_send_message', 'send a message',
    'Sends a REAL LinkedIn message as this person. chat = the exact name from li_list_chats, the chat\'s url, or a profile address (through its Message button; usually only for connections). Optional attachment: a photo, video or document (PDF, Word ...). Needs "Allow sending messages"; counts toward the daily limit.',
    { chat: { type: 'string', minLength: 1, maxLength: 500 }, text: { type: 'string', maxLength: 8000 }, ...photoArgs }, ['chat'], WRITE),

  // ── People and companies ──
  tool('li_profile', 'read a profile', 'Opens a person\'s profile: name, headline, location, connection degree, connections, followers, about, experience, education, and the buttons it offers (Connect, Message, Follow, Pending). Without profile: this account\'s own profile.',
    { profile, limit: { type: 'integer', minimum: 1, maximum: 20, default: 6, description: 'How many experience entries.' } }, [], READ),
  tool('li_company', 'read a company Page', 'Opens a company Page\'s About: name, tagline, followers, employees, about, website / industry / size / headquarters.',
    { company }, ['company'], READ),
  tool('li_connect', 'send an invitation', 'Sends a REAL invitation to connect, optionally with a note (300 characters; free accounts get only a few notes a month). Needs "Allow sending messages"; counts toward the daily limit.',
    { profile, note: { type: 'string', maxLength: 300 } }, ['profile'], WRITE),
  tool('li_invitations', 'received invitations', 'Lists the invitations to connect this account has received (name, headline, profile).',
    { limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, [], READ),
  tool('li_respond_invitation', 'accept or ignore an invitation', 'Accepts or ignores one received invitation (name as li_invitations shows it). Needs "Allow sending messages".',
    { name: { type: 'string', minLength: 1, maxLength: 200 }, action: { type: 'string', enum: ['accept', 'ignore'], default: 'accept' } }, ['name'], WRITE),
  tool('li_follow', 'follow / unfollow', 'Follows a person (profile) or a company Page (company), or unfollows with unfollow=true. Needs "Allow sending messages".',
    { profile, company, unfollow: { type: 'boolean', default: false } }, [], WRITE),

  // ── Finding things ──
  tool('li_search', 'search', 'Searches LinkedIn: type all (default), people, companies, jobs, posts or groups. For jobs, location narrows the place.',
    { query: { type: 'string', minLength: 1, maxLength: 200 }, type: { type: 'string', enum: ['all', 'people', 'companies', 'jobs', 'posts', 'groups'], default: 'all' }, location: { type: 'string', maxLength: 100 }, limit: { type: 'integer', minimum: 1, maximum: 40, default: 15 } }, ['query'], READ),
  tool('li_read_job', 'read a job', 'Opens one job: title, company, place, the Apply / Easy Apply button it shows, and the full description. url = the job\'s linkedin.com/jobs/view/... address (or its number).',
    { url: { type: 'string', minLength: 1, maxLength: 1000 } }, ['url'], READ),
  tool('li_notifications', 'notifications', 'Reads the account\'s notifications (text, time, link, unread).',
    { limit: { type: 'integer', minimum: 1, maximum: 60, default: 20 } }, [], READ),

  // ── Newer app (linkedin_v2) ──
  tool2('li_page_admin', 'company Page admin view', 'For a company Page this account administers: its dashboard, analytics (post results), followers, visitors, activity (notifications: mentions, comments, reactions) or posts, as LinkedIn shows them. Read only.',
    { page: { ...company, minLength: 1, description: 'The Page\'s linkedin.com/company/... address or its name in that address.' }, section: { type: 'string', enum: ['dashboard', 'analytics', 'followers', 'visitors', 'activity', 'posts'], default: 'dashboard' },
      max_chars: { type: 'integer', minimum: 1000, maximum: 20000, default: 9000 } }, ['page'], READ),
  tool2('li_sent_invitations', 'sent invitations', 'Lists the connection invitations this account sent that are still waiting. Read only.',
    { limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 } }, [], READ),
  tool2('li_withdraw_invitation', 'withdraw an invitation', 'Takes back one sent invitation (name as li_sent_invitations shows it). LinkedIn then does not allow inviting that person again for about 3 weeks. Needs "Allow sending messages".',
    { name: { type: 'string', minLength: 1, maxLength: 200 } }, ['name'], WRITE),
  // ── Newer app (groups_v1) ──
  toolMaker('LinkedIn', 'groups_v1')('li_join_group', 'join or leave a group',
    'Joins a LinkedIn group (action join; most groups send a request that an admin approves) or leaves one (leave). group_url = its linkedin.com/groups/<number>/ address (li_search type groups finds groups). Only groups the user asked for. Needs "Allow sending messages".',
    { group_url: { type: 'string', minLength: 1, maxLength: 1000 }, action: { type: 'string', enum: ['join', 'leave'], default: 'join' } }, ['group_url'],
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }),
];

// Toggles (like, follow, react ...) are not here: the app checks their state, and "unlike → like" must not be blocked.
export const LINKEDIN_DEDUPED = new Set(['li_create_post', 'li_comment', 'li_repost', 'li_send_message', 'li_connect', 'li_respond_invitation', 'li_withdraw_invitation']);

/** Checks before a LinkedIn command is queued. Returns the problem, or null. */
export function linkedinArgsProblem(name, args) {
  if (name === 'li_join_group' && !/linkedin\.com\/groups\/\d+/i.test(String(args.group_url || ''))) return 'group_url must be the group\'s linkedin.com/groups/<number>/ address.';
  if (name === 'li_create_post' || name === 'li_send_message') {
    const p = photoUrlsProblem(args) || photoProblem(args);
    if (p) return p;
    if (!String(args.text || '').trim() && !args.photo_url && !args.photo_data && !args.photo_urls && !args.document_url && !args.video_id && !args.picture_id) return 'text is required (or a photo / video / document).';
  }
  if (name === 'li_create_post') {
    if (args.document_url && !/^https:\/\//i.test(args.document_url)) return 'document_url must be a public https link.';
    if (args.document_url && (args.photo_url || args.photo_data || args.photo_urls || args.video_id || args.picture_id)) return 'A LinkedIn post has photos / a video or a document, not both.';
    if (args.when && !/^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:(00|15|30|45)$/.test(String(args.when).trim())) return 'when must be YYYY-MM-DD HH:MM with minutes 00, 15, 30 or 45 (the PC\'s local time).';
  }
  if (name === 'li_follow' && !args.profile && !args.company) return 'Give profile or company.';
  if (name === 'li_click' && typeof args.target === 'string' && !args.target.trim()) return 'target must not be empty.';
  return null;
}
