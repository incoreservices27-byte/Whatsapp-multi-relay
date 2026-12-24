// What every website platform (Facebook fb_*, Instagram ig_* ...) has in common: the tool shape, the shared "do
// anything a person can" tools, and how answers with a picture of the window are shown to Claude.

export const READ = { readOnlyHint: true, openWorldHint: true };
export const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };
export const screenshot = { type: 'boolean', default: false, description: 'Also return a picture of the window after the action.' };

/** Builds a tool of one platform: the account argument is added, and the tool is offered only with the capability. */
export function toolMaker(site, capability) {
  const account = {
    type: 'string',
    description: `The ${site} account to use, by its name in the app (get_status lists accounts with platform "${site.toLowerCase()}"). Case-insensitive. May be left out when only one ${site} account is connected.`,
  };
  return (name, title, description, properties, required, annotations) => ({
    name, title: `${site}: ${title}`, description,
    inputSchema: { type: 'object', properties: { account, ...properties }, ...(required.length ? { required } : {}), additionalProperties: false },
    annotations,
    requires: capability,
  });
}

/** The 8 tools every web platform has: look, screenshot, open, back, scroll, click, type, press_key. */
export function sharedTools(prefix, site, capability, pathExamples) {
  const tool = toolMaker(site, capability);
  return [
    tool(`${prefix}_look`, 'look at the page',
      `What the ${site} window shows now: address, title, the visible text, and every button / link / text box with a number (use the number with ${prefix}_click or ${prefix}_type). If a popup is open, only the popup is listed. screenshot=true adds a picture of the window.`,
      { screenshot, max_chars: { type: 'integer', minimum: 500, maximum: 20000, default: 4000 }, max_elements: { type: 'integer', minimum: 10, maximum: 400, default: 150 } }, [], READ),
    tool(`${prefix}_screenshot`, 'picture of the window', `A picture of what the ${site} window shows now (photos, videos' frames, layout).`, {}, [], READ),
    tool(`${prefix}_open`, 'open a page',
      `Opens a ${site} address (or a path such as ${pathExamples}) in the account's window and returns what it shows.`,
      { url: { type: 'string', minLength: 1, maxLength: 1000 }, screenshot }, ['url'], READ),
    tool(`${prefix}_back`, 'go back', 'Goes back to the previous page, like the browser\'s Back button.', { screenshot }, [], READ),
    tool(`${prefix}_scroll`, 'scroll', 'Scrolls the page down (positive pages) or up (negative) to load more, then returns what it shows.',
      { pages: { type: 'integer', minimum: -10, maximum: 10, default: 1 }, screenshot }, [], READ),
    tool(`${prefix}_click`, 'click',
      `Clicks an element with the real mouse: target is its number from ${prefix}_look, or its text / label (e.g. "Like", "Message"). Returns what the page shows after. Needs "Allow sending messages".`,
      { target: { type: ['string', 'integer'], description: `Element number from ${prefix}_look, or the button's / link's text.` }, wait_seconds: { type: 'integer', minimum: 0, maximum: 15, default: 2 }, screenshot }, ['target'], WRITE),
    tool(`${prefix}_type`, 'type text',
      `Types text with the real keyboard. target (number from ${prefix}_look, or the box's label) is clicked first; without it the text goes to the box that has the cursor. Line breaks never send. press_enter=true presses Enter at the end. clear=true empties the box first. Needs "Allow sending messages".`,
      { text: { type: 'string', minLength: 1, maxLength: 8000 }, target: { type: ['string', 'integer'] }, press_enter: { type: 'boolean', default: false }, clear: { type: 'boolean', default: false }, screenshot }, ['text'], WRITE),
    tool(`${prefix}_press_key`, 'press a key',
      'Presses one key: Enter, Escape (closes popups), Tab, Backspace, Delete, ArrowUp/Down/Left/Right, PageUp/PageDown, Home, End, Space. Keys other than Escape / Tab / arrows / paging need "Allow sending messages".',
      { key: { type: 'string', minLength: 1, maxLength: 20 }, screenshot }, ['key'], WRITE),
  ];
}

/** A photo / video given as photo_url (public https) or photo_data (base64): exactly one, https only. */
export const VIDEO_ID_PROBLEM = (args) => (args.video_id !== undefined && !/^vid_\d{8}-\d{6}-[a-f0-9]{4}$/.test(String(args.video_id))
  ? 'video_id must be one that make_video or list_videos gave (vid_...).' : null);

export function photoProblem(args, required = false) {
  if (VIDEO_ID_PROBLEM(args)) return VIDEO_ID_PROBLEM(args);
  if (args.picture_id !== undefined && !/^pic_\d{8}-\d{6}-[a-f0-9]{4}$/.test(String(args.picture_id))) return 'picture_id must be one that make_picture or list_videos gave (pic_...).';
  if ([args.photo_url, args.photo_data, args.video_id, args.picture_id].filter(Boolean).length > 1) return 'Give only one of photo_url, photo_data, video_id or picture_id.';
  if (args.photo_url && !/^https:\/\//i.test(args.photo_url)) return 'photo_url must be a public https link.';
  if (required && !args.photo_url && !args.photo_data && !args.video_id && !args.picture_id) return 'A photo or video is required: give photo_url (public https link), photo_data (base64) or video_id (from make_video).';
  return null;
}

/** Several photos / videos in one post (needs the platform's newer app capability). */
export const photoUrlsArg = {
  photo_urls: { type: 'array', items: { type: 'string', maxLength: 2000 }, minItems: 1, maxItems: 10, description: 'Several photos / videos in one post: public https links, in order (needs the updated app).' },
};

/** The app capability that brings photo_urls, by tool prefix. */
export const PHOTO_URLS_CAPABILITY = { fb: 'facebook_v2', ig: 'instagram_v2', li: 'linkedin_v2' };

/** Arguments added later to older tools: an older app would ignore them and do something else, so they are refused there. */
/** Arguments added later to older tools, by the app capability that brought them. */
export const NEWER_ARGS = {
  ig_create_post: [['instagram_v2', ['photo_urls']], ['video_v1', ['video_id']]],
  tt_upload_video: [['tiktok_v2', ['privacy', 'allow_comments', 'schedule_at']], ['video_v1', ['video_id']]],
  li_create_post: [['linkedin_v2', ['photo_urls', 'document_url', 'document_title', 'document_name', 'visibility', 'when']], ['video_v1', ['video_id']]],
  li_feed: [['linkedin_v2', ['from']]],
  li_comment: [['linkedin_v2', ['as_page']]],
  li_react: [['linkedin_v2', ['as_page']]],
  fb_create_post: [['facebook_v2', ['photo_urls']], ['video_v1', ['video_id']]],
  fb_schedule_post: [['video_v1', ['video_id']]],
  send_media: [['video_v1', ['video_id']]],
};

export function photoUrlsProblem(args) {
  if (!Array.isArray(args.photo_urls)) return null;
  if (args.photo_urls.some((u) => !/^https:\/\//i.test(String(u)) && !/^(pic|vid)_\d{8}-\d{6}-[a-f0-9]{4}$/.test(String(u)))) return 'Every photo_urls entry must be a public https link, or a picture_id / video_id made here.';
  if (args.photo_url || args.photo_data || args.video_id || args.picture_id) return 'Give photo_urls, or photo_url / photo_data / video_id / picture_id, not both.';
  return null;
}

export const photoArgs = {
  photo_url: { type: 'string', maxLength: 2000, description: 'A public https link to a photo or video.' },
  photo_data: { type: 'string', maxLength: 1500000, description: 'The photo / video as base64 (small files only, about 1 MB at most; otherwise use photo_url).' },
  filename: { type: 'string', maxLength: 200 },
  mimetype: { type: 'string', maxLength: 100 },
};

/** The answer for Claude: the window's picture becomes an image, everything else stays text. */
export function webAnswer(value) {
  if (!value || typeof value !== 'object' || !value.image_base64) return null;
  const { image_base64: data, image_mime: mime, ...rest } = value;
  return {
    content: [
      { type: 'text', text: JSON.stringify(rest, null, 2) },
      { type: 'image', data, mimeType: mime || 'image/jpeg' },
    ],
  };
}
