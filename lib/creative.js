// Making and posting (app capabilities "video_v1", "status_v1", "groups_v1"):
// make_video renders a storyboard into an MP4 on the PC (the relay turns the narration into speech first),
// list_videos shows the videos made; their video_id works in every posting tool.
// post_status posts a WhatsApp Status; group_invite_info / join_group / leave_group handle WhatsApp groups.

import { speak } from './media.js';

export const VIDEO_V1 = 'video_v1';
export const STATUS_V1 = 'status_v1';
export const GROUPS_V1 = 'groups_v1';

const account = {
  type: 'string',
  description: 'The WhatsApp number to use, by its name in the app (see get_status). May be left out when only one account is connected.',
};
const READ = { readOnlyHint: true, openWorldHint: false };
const MAKE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const SEND = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const tool = (requires, withAccount, name, title, description, properties, required, annotations) => ({
  name, title, description,
  inputSchema: { type: 'object', properties: { ...(withAccount ? { account } : {}), ...properties }, ...(required.length ? { required } : {}), additionalProperties: false },
  annotations, requires,
});

export const videoIdArg = {
  video_id: { type: 'string', maxLength: 40, description: 'A video made with make_video (its video_id), instead of a link (needs the updated app).' },
};

const scene = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string', maxLength: 200, description: 'Big words on screen (a headline). Emoji work.' },
    caption: { type: 'string', maxLength: 300, description: 'Smaller line under the headline.' },
    image_url: { type: 'string', maxLength: 2000, description: 'A photo filling the screen (public https link: JPEG, PNG or WebP), slowly zooming.' },
    narration: { type: 'string', maxLength: 400, description: 'What a computer voice says during this scene (also shown as subtitles). The scene lasts at least as long as the speech.' },
    duration: { type: 'number', minimum: 0.5, maximum: 30, description: 'Seconds on screen (default 3, or the narration\'s length).' },
    background: { type: 'string', maxLength: 60, description: 'A colour "#0f172a", or two or more for a gradient "#0f172a,#1d4ed8" (under the photo, or alone).' },
    text_color: { type: 'string', maxLength: 9, description: 'Colour of the words, default "#ffffff".' },
    position: { type: 'string', enum: ['top', 'middle', 'bottom'], description: 'Where the words are (default middle).' },
    zoom: { type: 'boolean', description: 'false keeps the photo still.' },
  },
};

export const CREATIVE_TOOLS = [
  tool(VIDEO_V1, false, 'make_video', 'Make a video',
    'Makes a short MP4 video on the PC from scenes you write: headline and caption text, photos (links), a spoken voice-over per scene (computer voice, subtitled) and background music (a link). Nothing is posted: the answer has a preview picture and a video_id, which fb_create_post, fb_schedule_post, ig_create_post (a reel), tt_upload_video, li_create_post, send_media and post_status take. Show the user the preview and the words before posting. format: vertical (1080×1920, for TikTok / Reels / Status), square or landscape. Voice-over: 1500 characters in all at most; languages en, es, fr, zh, ja, ko (not Urdu). Up to 3 minutes; making it takes from seconds to a minute or two (if the answer is "still working", ask get_result).',
    {
      title: { type: 'string', maxLength: 120, description: 'A name for the video (for list_videos).' },
      format: { type: 'string', enum: ['vertical', 'square', 'landscape'], default: 'vertical' },
      scenes: { type: 'array', minItems: 1, maxItems: 20, items: scene, description: 'The scenes, in order.' },
      voice_language: { type: 'string', enum: ['en', 'es', 'fr', 'zh', 'ja', 'ko'], default: 'en', description: 'Language of the narration.' },
      music_url: { type: 'string', maxLength: 2000, description: 'Background music: a public https link to an MP3 / M4A / WAV / OGG (only music the user may use).' },
      music_volume: { type: 'number', minimum: 0, maximum: 1, default: 0.25 },
      captions: { type: 'boolean', default: true, description: 'Show the narration as subtitles.' },
      watermark: { type: 'string', maxLength: 60, description: 'Small text in a top corner, e.g. "@yourbrand".' },
      transition: { type: 'string', enum: ['fade', 'none'], default: 'fade' },
    }, ['scenes'], MAKE),
  tool(VIDEO_V1, false, 'list_videos', 'Videos made', 'The videos made with make_video on the PC (newest first, the last 40 are kept): video_id, title, length, size, format.',
    { limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 } }, [], READ),
  tool(STATUS_V1, true, 'post_status', 'Post a WhatsApp Status',
    'Posts a REAL WhatsApp Status update from one number, seen by its contacts for 24 hours: text, or a photo / video (url, data, or video_id from make_video) with an optional caption. Done through WhatsApp\'s own Status screen. Needs "Allow sending messages"; counts toward the daily limit.',
    {
      text: { type: 'string', maxLength: 700, description: 'A text status.' },
      url: { type: 'string', maxLength: 2000, description: 'A public https link to a photo or video (at most 16 MB).' },
      data: { type: 'string', maxLength: 1500000, description: 'The photo / video as base64 (small files).' },
      ...videoIdArg,
      filename: { type: 'string', maxLength: 120 },
      mimetype: { type: 'string', maxLength: 100 },
      caption: { type: 'string', maxLength: 700, description: 'Text under a photo / video status.' },
    }, [], SEND),
  tool(GROUPS_V1, true, 'group_invite_info', 'What a group link leads to',
    'Shows the group behind a WhatsApp invite link (https://chat.whatsapp.com/...): its name, members, description, whether an admin must approve, whether this number is already in it. Does not join. Read only.',
    { invite_link: { type: 'string', minLength: 10, maxLength: 200 } }, ['invite_link'], READ),
  tool(GROUPS_V1, true, 'join_group', 'Join a WhatsApp group',
    'Joins a WhatsApp group through its invite link (or asks to join, when an admin approves members). Only groups the user asked to join. Needs "Allow sending messages".',
    { invite_link: { type: 'string', minLength: 10, maxLength: 200 } }, ['invite_link'], WRITE),
  tool(GROUPS_V1, true, 'leave_group', 'Leave a WhatsApp group',
    'Leaves a WhatsApp group (chat = its exact name). The group stays in the chat list, read only. Only when the user asked. Needs "Allow sending messages".',
    { chat: { type: 'string', minLength: 1, maxLength: 200, description: 'The group\'s exact name.' } }, ['chat'], { ...WRITE, destructiveHint: true }),
];

export const CREATIVE_NAMES = new Set(CREATIVE_TOOLS.map((t) => t.name));
export const CREATIVE_DEDUPED = new Set(['post_status', 'join_group', 'leave_group']);
export const CREATIVE_WAIT_MS = { make_video: 55000, post_status: 50000 };

export const CREATIVE_INSTRUCTIONS = `MAKING AND POSTING (newer app): make_video makes a short MP4 on the PC from scenes you write (text, photos,
voice-over, music) and answers with a preview and a video_id; post it with video_id in fb_create_post, ig_create_post,
tt_upload_video, li_create_post, fb_schedule_post, send_media or post_status. Show the user the preview and the words
before posting. post_status posts a WhatsApp Status. Groups: group_invite_info / join_group / leave_group (WhatsApp
invite links), fb_join_group, li_join_group — only groups the user asked for. Commenting: fb_comment, ig_comment,
tt_comment, li_comment.`;

const IMG = /^https:\/\//i;
const VIDEO_ID = /^vid_\d{8}-\d{6}-[a-f0-9]{4}$/;
export const NARRATION_MAX = 1500;

/** Checks before a command is queued. Returns the problem, or null. */
export function creativeArgsProblem(name, args) {
  if (name === 'make_video') {
    for (const [i, s] of args.scenes.entries()) {
      if (!s.text && !s.caption && !s.image_url && !s.narration && !s.background) return `Scene ${i + 1} is empty: give text, caption, image_url, narration or background.`;
      if (s.image_url && !IMG.test(s.image_url)) return `Scene ${i + 1}: image_url must be a public https link.`;
    }
    const spoken = args.scenes.reduce((n, s) => n + String(s.narration || '').length, 0);
    if (spoken > NARRATION_MAX) return `The narration is ${spoken} characters; at most ${NARRATION_MAX} in all (about a minute and a half of speech).`;
    if (args.music_url && !IMG.test(args.music_url)) return 'music_url must be a public https link.';
  }
  if (name === 'post_status') {
    const media = ['url', 'data', 'video_id', 'picture_id'].filter((k) => args[k]);
    if (media.length > 1) return 'Give one of url, data, video_id or picture_id.';
    if (!media.length && !String(args.text || '').trim()) return 'Give text (a text status), or a photo / video (url, data, video_id or picture_id).';
    if (media.length && args.text) return 'A photo / video status takes caption, not text.';
    if (args.url && !IMG.test(args.url)) return 'url must be a public https link.';
  }
  if (args.video_id !== undefined && !VIDEO_ID.test(String(args.video_id))) return 'video_id must be one that make_video or list_videos gave (vid_...).';
  if (/^(group_invite_info|join_group)$/.test(name) && !/^(https:\/\/)?chat\.whatsapp\.com\/(invite\/)?[A-Za-z0-9]{18,32}\/?$/.test(String(args.invite_link).trim()))
    return 'invite_link must be a WhatsApp group link: https://chat.whatsapp.com/...';
  return null;
}

/** The narration of each scene turned into speech (MP3, base64), for the app to mix in. Returns { narrations } or { error }. */
export async function narrationsFor(args) {
  const narrations = [];
  for (const [i, s] of args.scenes.entries()) {
    const words = String(s.narration || '').trim();
    if (!words) continue;
    const spoken = await speak(words, args.voice_language || 'en');
    if (spoken.error) return { error: `Scene ${i + 1}: ${spoken.error}` };
    narrations.push({ scene: i, data: spoken.data });
  }
  return { narrations };
}
