// Pictures, reading files, editing web messages and active status (app capabilities "picture_v1", "files_v1",
// "webedit_v1", "presence_v1"):
// make_picture designs a picture on the PC (text, photo, logo, colours) and answers with it and a picture_id, which every
// posting tool takes like a video_id. read_file reads a picture or document (PDF, Word, PowerPoint, text) from a link;
// get_media now reads WhatsApp documents too. fb_ / ig_ / li_edit_message edit one of our own chat messages.
// active_status (WhatsApp's last seen and online) and fb_ / ig_ / li_ / tt_active_status turn the "active now" dot on / off.

import { toolMaker } from './web-tools.js';

export const PICTURE_V1 = 'picture_v1';
export const FILES_V1 = 'files_v1';
export const WEBEDIT_V1 = 'webedit_v1';
export const PRESENCE_V1 = 'presence_v1';

const READ = { readOnlyHint: true, openWorldHint: true };
const MAKE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const account = {
  type: 'string',
  description: 'The WhatsApp number to use, by its name in the app (see get_status). May be left out when only one account is connected.',
};
const tool = (requires, withAccount, name, title, description, properties, required, annotations) => ({
  name, title, description,
  inputSchema: { type: 'object', properties: { ...(withAccount ? { account } : {}), ...properties }, ...(required.length ? { required } : {}), additionalProperties: false },
  annotations, requires,
});

export const pictureIdArg = {
  picture_id: { type: 'string', maxLength: 40, description: 'A picture made with make_picture (its picture_id), instead of a link (needs the updated app).' },
};
const status = {
  action: { type: 'string', enum: ['get', 'on', 'off'], default: 'get', description: 'get shows it; on / off changes it.' },
};

export const MORE_TOOLS = [
  tool(PICTURE_V1, false, 'make_picture', 'Make a picture post',
    'Designs a picture on the PC for a post, story or status: a headline and caption over a colour / gradient or a photo (a link), an optional logo (a link) in the corner, a footer band (phone number, website, offer) and a small watermark. Nothing is posted: the answer shows the picture and a picture_id, which fb_create_post, fb_schedule_post, ig_create_post, li_create_post, fb_ / ig_ / li_send_message, send_media and post_status take (photo_urls also take picture_ids, for a carousel). Look at it and show the user before posting. format: square 1080×1080 (default), portrait 1080×1350 (Instagram), vertical 1080×1920 (stories, Status), landscape 1920×1080.',
    {
      title: { type: 'string', maxLength: 120, description: 'A name for it (for list_videos).' },
      format: { type: 'string', enum: ['square', 'portrait', 'vertical', 'landscape'], default: 'square' },
      text: { type: 'string', maxLength: 200, description: 'The headline (big words). Emoji work.' },
      caption: { type: 'string', maxLength: 300, description: 'A smaller line under the headline.' },
      image_url: { type: 'string', maxLength: 2000, description: 'A photo filling the picture (public https link: JPEG, PNG or WebP).' },
      background: { type: 'string', maxLength: 60, description: 'A colour "#0f172a", or two or more for a gradient "#0f172a,#1d4ed8".' },
      text_color: { type: 'string', maxLength: 9, description: 'Colour of the words, default "#ffffff".' },
      position: { type: 'string', enum: ['top', 'middle', 'bottom'], description: 'Where the words are (default middle).' },
      logo_url: { type: 'string', maxLength: 2000, description: 'A logo (public https link, PNG with a clear background works best), top-left.' },
      footer: { type: 'string', maxLength: 120, description: 'A band along the bottom: e.g. "Call 0300 1234567 · www.example.com".' },
      footer_color: { type: 'string', maxLength: 9, description: 'Colour of the footer band (default dark).' },
      watermark: { type: 'string', maxLength: 60, description: 'Small text in the top-right corner, e.g. "@yourbrand".' },
    }, [], MAKE),
  tool(FILES_V1, false, 'read_file', 'Read a picture or document',
    'Reads a file on the PC from a public https link (or base64 data): a picture is shown to you; a PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx, words only) or text file is turned into its text (60,000 characters at most), and the first pages of a scanned PDF come as pictures. Use it for links from fb_ / ig_ / li_ / tt_chat_media, posts or the user. For WhatsApp files use get_media. Read only.',
    {
      url: { type: 'string', maxLength: 4000, description: 'Public https link to the file (20 MB at most).' },
      data: { type: 'string', maxLength: 1500000, description: 'The file as base64 (small files).' },
      filename: { type: 'string', maxLength: 200, description: 'Its name (helps tell the kind of file).' },
      mimetype: { type: 'string', maxLength: 100 },
    }, [], READ),
  tool(PRESENCE_V1, true, 'active_status', 'WhatsApp last seen and online',
    'Shows or changes who sees this WhatsApp number\'s "last seen" and "online" (its active status), in WhatsApp\'s Privacy settings. off: nobody sees last seen, and online follows it (WhatsApp then also hides others\' last seen from this number). on: last seen to everyone (or who=contacts) and online to everyone. Only when the user asked. Changing it needs "Allow sending messages".',
    { ...status, who: { type: 'string', enum: ['everyone', 'contacts'], default: 'everyone', description: 'With on: who sees last seen.' } }, [], WRITE),
];

const SITES = { fb: 'Facebook', ig: 'Instagram', li: 'LinkedIn', tt: 'TikTok' };
const CAP = { fb: 'facebook_v1', ig: 'instagram_v1', li: 'linkedin_v1', tt: 'tiktok_v1' };
const chat = { type: 'string', minLength: 1, maxLength: 500, description: 'The chat: the person\'s / group\'s name as list_chats shows it, or the chat\'s url.' };

/** Web tools: each needs its platform's app support and the new capability. */
export const MORE_WEB_TOOLS = [];
for (const [p, site] of Object.entries(SITES)) {
  const make = toolMaker(site, CAP[p]);
  const add = (cap, ...a) => MORE_WEB_TOOLS.push({ ...make(...a), requires: cap });
  if (p !== 'tt')
    add(WEBEDIT_V1, `${p}_edit_message`, 'edit a message',
      `Edits one of YOUR OWN messages in a ${site} chat: old_text is the message exactly as ${p}_read_chat shows it, new_text replaces it (people see it was edited). ${site} allows this only for about 15 minutes after sending. Only a message the user pointed at; when the wording is your idea, show it first. Needs "Allow sending messages".`,
      { chat, old_text: { type: 'string', minLength: 1, maxLength: 4000 }, new_text: { type: 'string', minLength: 1, maxLength: 4000 } }, ['chat', 'old_text', 'new_text'],
      { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true });
  add(PRESENCE_V1, `${p}_active_status`, 'active status',
    p === 'li'
      ? 'Shows or changes who sees when this LinkedIn account is active (the green dot): off = no one; on = your connections only (or who=everyone, all LinkedIn members). Only when the user asked. Changing it needs "Allow sending messages".'
      : `Shows or turns on / off this ${site} account's active status ("Active now" / the green dot). While off, ${site} also hides others' active status from this account. Only when the user asked. Changing it needs "Allow sending messages".`,
    { ...status, ...(p === 'li' ? { who: { type: 'string', enum: ['connections', 'everyone'], description: 'With on: who sees it (default: connections).' } } : {}) }, [], WRITE);
  add(FILES_V1, `${p}_chat_media`, 'pictures and files in a chat',
    `Lists the pictures and files (PDF, Word ...) in a ${site} chat that are on screen, newest last, with their links and who sent them. Give a link to read_file to see the picture or read the document. Read only.`,
    { chat, limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }, ['chat'], READ);
}

export const MORE_NAMES = new Set(MORE_TOOLS.map((t) => t.name));
export const MORE_DEDUPED = new Set(['fb_edit_message', 'ig_edit_message', 'li_edit_message']);
export const MORE_WAIT_MS = { make_picture: 45000, read_file: 45000, active_status: 40000 };

/** picture_id beside video_id in every tool that takes one, and beside photo_url in web messages. */
export const PICTURE_ID_TOOLS = ['fb_create_post', 'fb_schedule_post', 'ig_create_post', 'li_create_post', 'fb_send_message', 'ig_send_message', 'li_send_message', 'send_media', 'post_status'];

export const MORE_INSTRUCTIONS = `PICTURES, FILES, EDITS, ACTIVE STATUS (newer app): make_picture designs a picture post (headline, photo, logo,
footer) and answers with it and a picture_id for any posting tool; check it and show the user first. read_file reads a
picture or a PDF / Word / PowerPoint from a link; fb_ / ig_ / li_ / tt_chat_media list the pictures and files in a chat;
get_media reads WhatsApp PDFs and documents too. fb_ / ig_ / li_edit_message edit your own recent message.
active_status (WhatsApp last seen / online) and fb_ / ig_ / li_ / tt_active_status turn active status on or off, only
when the user asked.`;

const PICTURE_ID = /^pic_\d{8}-\d{6}-[a-f0-9]{4}$/;
const LIBRARY_ID = /^(pic|vid)_\d{8}-\d{6}-[a-f0-9]{4}$/;
export const isLibraryId = (s) => LIBRARY_ID.test(String(s));

/** Checks before a command is queued. Returns the problem, or null. */
export function moreArgsProblem(name, args) {
  if (args.picture_id !== undefined && !PICTURE_ID.test(String(args.picture_id))) return 'picture_id must be one that make_picture or list_videos gave (pic_...).';
  if (args.picture_id && args.video_id) return 'Give picture_id or video_id, not both.';
  if (name === 'make_picture') {
    if (!args.text && !args.caption && !args.image_url && !args.background) return 'The picture is empty: give text, caption, image_url or background.';
    for (const k of ['image_url', 'logo_url']) if (args[k] && !/^https:\/\//i.test(args[k])) return `${k} must be a public https link.`;
  }
  if (name === 'read_file') {
    if (!!args.url === !!args.data) return 'Give either url (a public https link) or data (base64), exactly one.';
    if (args.url && !/^https:\/\//i.test(args.url)) return 'url must be a public https link.';
  }
  if (/_edit_message$/.test(name) && String(args.old_text).trim() === String(args.new_text).trim()) return 'new_text is the same as old_text.';
  return null;
}

/** An answer with a picture (image_base64) and / or several (images: [{data, mime}]). */
export function filesAnswer(value) {
  if (!value || typeof value !== 'object') return null;
  const { image_base64: one, image_mime: oneMime, images, ...rest } = value;
  const pics = [...(one ? [{ data: one, mime: oneMime || 'image/jpeg' }] : []), ...(Array.isArray(images) ? images : [])];
  if (!pics.length) return null;
  if (images) rest.pictures_attached = pics.length;
  return {
    content: [
      { type: 'text', text: JSON.stringify(rest, null, 2) },
      ...pics.filter((p) => p && p.data).map((p) => ({ type: 'image', data: p.data, mimeType: p.mime || 'image/jpeg' })),
    ],
  };
}
