// More WhatsApp tools (app capability "whatsapp_v2"): groups, search, chat actions, forwarding, Business labels,
// and the screen tools (wa_look, wa_click ...) for anything the ready-made tools do not cover.
export const WA_V2 = 'whatsapp_v2';

const account = {
  type: 'string',
  description: 'The WhatsApp number to use, by its name in the app (see get_status). May be left out when only one account is connected.',
};
const chat = { type: 'string', description: 'Exact chat name (read_chat gives it as chat_id).' };
const phone = { type: 'string', description: 'The chat\'s phone number with country code, e.g. 923001234567.' };
const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const SEND = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const tool = (name, title, description, properties, required, annotations) => ({
  name, title, description,
  inputSchema: { type: 'object', properties: { account, ...properties }, ...(required.length ? { required } : {}), additionalProperties: false },
  annotations, requires: WA_V2,
});
const pageResult = {
  screenshot: { type: 'boolean', default: false, description: 'Also return a picture of the window.' },
};

export const WHATSAPP_MORE_TOOLS = [
  tool('list_groups', 'List groups', 'Lists the groups this number is in: name, member count, whether we are admin, unread, archived / muted, last activity. Read only.',
    { limit: { type: 'integer', minimum: 1, maximum: 300, default: 100 } }, [], READ),
  tool('group_info', 'Group info', 'One group\'s description, creation date, admins, whether only admins can send, and its members (name, number, admin). Read only.',
    { chat: { type: 'string', minLength: 1, description: 'The group\'s exact name.' }, limit: { type: 'integer', minimum: 1, maximum: 1024, default: 300 } }, ['chat'], READ),
  tool('search_messages', 'Search messages', 'Finds messages containing a text, in all chats or in one chat (chat or phone): chat, sender, time, text and message_id. Read only; read_chat (with before_message_id) shows the conversation around a result.',
    { query: { type: 'string', minLength: 2, maxLength: 200 }, chat, phone, limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }, ['query'], READ),
  tool('chat_action', 'Archive, pin, mute or mark a chat', 'Archives / unarchives, pins / unpins (3 at most), mutes (hours, 0 = always) / unmutes, or marks a chat read / unread, with WhatsApp\'s own action. mark_read sends read receipts (blue ticks). Needs "Allow sending messages".',
    { chat, phone, action: { type: 'string', enum: ['archive', 'unarchive', 'pin', 'unpin', 'mute', 'unmute', 'mark_read', 'mark_unread'] },
      hours: { type: 'integer', minimum: 0, maximum: 8760, default: 8, description: 'For mute: how long (0 = always).' } }, ['action'], WRITE),
  tool('forward_message', 'Forward a message', 'Forwards one message (message_id from read_chat in chat / phone) to another EXISTING chat (to_chat / to_phone), as WhatsApp\'s Forward does (shows "Forwarded"). A REAL message: needs "Allow sending messages" and counts toward the daily limit.',
    { chat, phone, message_id: { type: 'string', minLength: 1, maxLength: 200 },
      to_chat: { type: 'string', description: 'Exact name of the chat to forward to.' }, to_phone: { type: 'string', description: 'Or the phone number of an existing chat.' } }, ['message_id'], SEND),
  tool('list_labels', 'WhatsApp Business labels', 'WhatsApp Business only: the labels (New customer, Paid ...) with the chats that have each; with chat / phone, also that chat\'s labels. Read only.',
    { chat, phone }, [], READ),
  tool('set_label', 'Label a chat', 'WhatsApp Business only: adds a label to a chat, or removes it (remove=true). Needs "Allow sending messages".',
    { chat, phone, label: { type: 'string', minLength: 1, maxLength: 100, description: 'The label\'s name as list_labels shows it.' }, remove: { type: 'boolean', default: false } }, ['label'], WRITE),

  tool('wa_look', 'Look at the WhatsApp window', 'What the WhatsApp window shows now: its text and numbered buttons / links / boxes (use the number with wa_click / wa_type). For things no other tool covers (polls, contact cards, settings ...). Read only.',
    { max_chars: { type: 'integer', minimum: 500, maximum: 20000, default: 4000 }, ...pageResult }, [], READ),
  tool('wa_screenshot', 'Screenshot of WhatsApp', 'A picture of the WhatsApp window. Read only.', {}, [], READ),
  tool('wa_scroll', 'Scroll WhatsApp', 'Scrolls the WhatsApp window (pages: positive = down, negative = up). Read only.',
    { pages: { type: 'integer', minimum: -10, maximum: 10, default: 1 }, ...pageResult }, [], READ),
  tool('wa_click', 'Click in WhatsApp', 'Clicks an element: its number from wa_look, or its text. A real click as the person: needs "Allow sending messages". Only do what the user asked.',
    { target: { type: 'string', minLength: 1, maxLength: 200 }, wait_seconds: { type: 'integer', minimum: 0, maximum: 15, default: 2 }, ...pageResult }, ['target'], WRITE),
  tool('wa_type', 'Type in WhatsApp', 'Types text (into target, a box number from wa_look or its label, or where the cursor is); press_enter=true presses Enter, which SENDS in a message box. Needs "Allow sending messages"; with press_enter it counts toward the daily limit. For normal messages use send_message.',
    { text: { type: 'string', minLength: 1, maxLength: 8000 }, target: { type: 'string', maxLength: 200 }, clear: { type: 'boolean', default: false }, press_enter: { type: 'boolean', default: false }, ...pageResult }, ['text'], SEND),
  tool('wa_press_key', 'Press a key in WhatsApp', 'Presses one key (Escape, Enter, Tab, ArrowDown ...). Enter and other keys that can change something need "Allow sending messages".',
    { key: { type: 'string', minLength: 1, maxLength: 30 }, ...pageResult }, ['key'], WRITE),
];

export const WHATSAPP_MORE_NAMES = new Set(WHATSAPP_MORE_TOOLS.map((t) => t.name));
export const WHATSAPP_MORE_DEDUPED = new Set(['forward_message']);

export const WHATSAPP_MORE_INSTRUCTIONS = `MORE WHATSAPP TOOLS: send_message and send_media take reply_to (a message_id) to answer one message as a
quoted reply; in a group, tag people in send_message's text as @[Their Name] or @+923001234567 (@[everyone] tags all).
read_chat takes before_message_id to read older messages. list_groups / group_info, search_messages, chat_action
(archive, pin, mute, mark read / unread), forward_message, list_labels / set_label (WhatsApp Business). For anything
else: wa_look shows the WhatsApp window with numbered elements, then wa_click / wa_type / wa_press_key / wa_scroll.`;

/** Problems the relay can see before asking the app. */
export function whatsappMoreArgsProblem(name, args) {
  const one = (a, b) => !!args[a] === !!args[b];
  switch (name) {
    case 'chat_action':
    case 'set_label':
      if (one('chat', 'phone')) return 'Give either chat or phone (exactly one).';
      return null;
    case 'list_labels':
    case 'search_messages':
      if (args.chat && args.phone) return 'Give chat or phone, not both.';
      return null;
    case 'forward_message':
      if (one('chat', 'phone')) return 'Give the chat the message is in: chat or phone (exactly one).';
      if (one('to_chat', 'to_phone')) return 'Give where to forward it: to_chat or to_phone (exactly one).';
      return null;
    default:
      return null;
  }
}
