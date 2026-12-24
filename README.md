# WhatsApp Multi Manager: MCP relay

The app itself lives in `ABD-GIT-13/Whatsapp-Manager` (`desktop-csharp/`); this repository holds only the relay
(copied from that repository's `mcp-relay/` folder) so Vercel can deploy it directly.

Lets Claude (or any MCP client) use the WhatsApp Multi Manager app on your PC: list and read chats, send messages
from any of your numbers to an existing chat or to a new number, and run the unanswered-chats check.

```
Claude ──MCP──▶ relay on Vercel (this folder) ◀── the app checks in every 10 s (2 s while Claude is active)
                       │
                  MongoDB Atlas (your existing database, separate "wam_mcp_relay" database inside it)
```

Nothing connects into the PC: the app only makes outgoing HTTPS calls. Claude logs in with OAuth: when you add the
connector, a page opens where you paste the token from the app (like a WordPress application password). The relay
stores only hashes of tokens.

## Tools

| Tool | What it does |
|---|---|
| `get_status` | App online?, numbers (connected / QR / loading, unread), report settings and last check, AI sending limits |
| `list_chats` | Recent chats of a number: last message, who wrote last, time, phone. Filters: `unread`, `waiting_on_us`, `waiting_on_them`, search |
| `read_chat` | Latest messages of one chat, by exact name or phone number (read only, nothing marked as read) |
| `send_message` | Sends a text from a number, to `phone` (existing or new chat) or `chat` (exact chat/group name). Line breaks, emoji and *bold* work |
| `react_to_message` | Adds, changes or removes **our** emoji reaction on any message (`emoji: ""` removes it). `message_id` comes from `read_chat` |
| `edit_message` | Rewrites one of **our own** messages (WhatsApp allows it for 15 minutes, text only, and shows "edited") |
| `delete_message` | Deletes a message for everybody (our own, about 2 days) or only for us (`for_everyone: false`) |
| `get_media` | The photo, voice note, audio, video or document of one message: a photo is shown to Claude, a voice note comes back as text (Cloudflare Workers AI speech-to-text), a video gives its preview picture, caption and length |
| `send_media` | Sends a photo, video, audio file or document (from a public https link or small base64 data), with an optional caption |
| `send_voice` | Sends spoken audio: text turned into speech (Workers AI text-to-speech; en, es, fr, zh, ja, ko, not Urdu) or an audio file from a link. It arrives as an audio file, not as a recorded voice-note bubble |
| `check_unanswered` | Runs the unanswered check now; optionally posts the report to the group |
| `get_result` | The result of a command that took longer than the wait (slow sends) |

#### More WhatsApp tools (app 4.8.0+)

| Tool | What it does |
|---|---|
| `send_message` / `send_media` `reply_to` | Answer one message as a quoted reply (`message_id` from `read_chat`) |
| `send_message` tags | In a group, `@[Name]` or `@+923001234567` tags a member, `@[everyone]` tags all |
| `read_chat` `before_message_id` | Page back through older messages |
| `list_groups`, `group_info` | Groups of a number; one group's description, admins and members |
| `search_messages` | Messages containing a text, in all chats or one |
| `chat_action` | Archive / unarchive, pin / unpin, mute / unmute, mark read / unread |
| `forward_message` | Forward a message to an existing chat (counts toward the daily limit) |
| `list_labels`, `set_label` | WhatsApp Business labels |
| `wa_look`, `wa_screenshot`, `wa_scroll`, `wa_click`, `wa_type`, `wa_press_key` | The WhatsApp window like a person sees it, for anything else |

### Making videos, WhatsApp Status and groups (app 4.11.0+)

| Tool | What it does |
|---|---|
| `make_video` | Makes a short MP4 on the PC from scenes Claude writes: headline / caption text, photos (links), a voice-over per scene (Workers AI text-to-speech, subtitled), background music (a link). Vertical, square or landscape, up to 3 minutes. Answers with a preview picture and a `video_id` |
| `list_videos` | The videos made (the newest 40 are kept on the PC) |
| `video_id` | Accepted by `fb_create_post`, `fb_schedule_post`, `ig_create_post` (a reel), `tt_upload_video`, `li_create_post`, `send_media` and `post_status` |
| `post_status` | Posts a WhatsApp Status: text, or a photo / video with a caption |
| `group_invite_info`, `join_group`, `leave_group` | WhatsApp groups: what an invite link leads to, joining through it, leaving |
| `fb_join_group` | Join (answering the group's questions), cancel a request, or leave a Facebook group |
| `li_join_group` | Join or leave a LinkedIn group |

### Facebook tools (app 4.4.0+, Facebook accounts)

Facebook accounts (added in the app with **+ Add Account → Facebook**) each have their own window and login. Claude
works in that window like a person: it opens pages, reads them, and clicks and types with real mouse and keyboard
input. Reading is always allowed; anything that changes something needs **Allow sending messages**, and messages,
posts and comments count toward the daily limit. The Facebook interface should be in English.

| Tool | What it does |
|---|---|
| `fb_look` | What the window shows: address, visible text, and every button / link / box with a number (optional screenshot) |
| `fb_screenshot` | A picture of the window |
| `fb_open`, `fb_back`, `fb_scroll` | Open a facebook.com / messenger.com page, go back, scroll |
| `fb_click`, `fb_type`, `fb_press_key` | Click an element (number from `fb_look` or its text), type text, press a key: anything a person can do |
| `fb_list_chats`, `fb_read_chat`, `fb_send_message` | Messenger: chats, messages, send a message (optional photo; to a chat or a profile) |
| `fb_feed`, `fb_read_post` | Posts from the feed or a profile / Page / group; one post with its comments |
| `fb_create_post` | Post on the timeline, a Page or a group (optional photo) |
| `fb_comment`, `fb_react` | Comment or reply to a comment; like / love / care / haha / wow / sad / angry |
| `fb_search` | Search people, Pages, groups, posts, videos, events, Marketplace |
| `fb_notifications` | Notifications |
| `fb_friend_requests`, `fb_respond_friend_request`, `fb_add_friend` | Friend requests |
| `fb_switch_profile` | Switch between the personal profile and its Pages |
| `fb_message_requests`, `fb_respond_message_request` | Messenger message requests (or spam); accept / delete (app 4.9.0+) |
| `fb_moderate_comment` | Hide, unhide or delete one comment (app 4.9.0+) |
| `fb_inbox`, `fb_inbox_reply` | Meta Business Suite inbox: Messenger, Instagram DMs and comments in one place (app 4.9.0+) |
| `fb_schedule_post` | Business Suite composer: post or story to the Page and / or Instagram, now or later (app 4.9.0+) |
| `fb_page_insights` | Business Suite insights of the Page (app 4.9.0+) |
| `fb_group_requests`, `fb_group_approve` | Group admin: member requests and pending posts (app 4.9.0+) |
| `fb_create_post` `photo_urls` | Several photos in one post (app 4.9.0+) |

### Instagram tools (app 4.5.0+, Instagram accounts)

Instagram accounts work the same way (**+ Add Account → Instagram**), with the same shared tools (`ig_look`,
`ig_screenshot`, `ig_open`, `ig_back`, `ig_scroll`, `ig_click`, `ig_type`, `ig_press_key`) and these ready-made ones:

| Tool | What it does |
|---|---|
| `ig_list_chats`, `ig_read_chat`, `ig_send_message` | Direct: chats (primary / general / requests), messages, send (text or photo; to a chat or a @username) |
| `ig_feed`, `ig_profile`, `ig_read_post` | Home feed; a profile (counts, bio, follow state, recent posts); a post with its comments |
| `ig_create_post` | Post a photo (or a video, shared as a reel) with a caption |
| `ig_comment`, `ig_like`, `ig_save_post` | Comment or reply to a comment; like / unlike; save / unsave |
| `ig_follow` | Follow / unfollow |
| `ig_search` | Accounts, hashtags and places; `#tag` opens the hashtag's posts |
| `ig_notifications`, `ig_follow_requests`, `ig_respond_follow_request` | Notifications and follow requests |
| `ig_stories` | Who has a story (seen or not), without watching it |
| `ig_create_post` `photo_urls` | Carousel of up to 10 photos / videos (app 4.10.0+) |
| `ig_respond_message_request` | Accept / delete a message request (`ig_list_chats` folder `requests` lists them) (app 4.10.0+) |
| `ig_manage_post` | Own post: edit caption, delete, archive, comments off / on, hide / show likes (app 4.10.0+) |
| `ig_comment_action` | Like / unlike, delete, pin / unpin a comment (app 4.10.0+) |
| `ig_followers` | Followers / following lists (app 4.10.0+) |
| `ig_switch_account` | Switch between the Instagram accounts added to the login |

### TikTok tools (app 4.6.0+, TikTok accounts)

TikTok accounts (**+ Add Account → TikTok**) have the same shared tools (`tt_look`, `tt_screenshot`, `tt_open`,
`tt_back`, `tt_scroll`, `tt_click`, `tt_type`, `tt_press_key`) and these ready-made ones:

| Tool | What it does |
|---|---|
| `tt_list_chats`, `tt_read_chat`, `tt_send_message` | Messages: conversations, messages, send (to a chat or a @username) |
| `tt_feed` | For You / Following / Friends / Explore videos with their counts |
| `tt_profile`, `tt_read_video`, `tt_my_videos` | A profile (counts, bio, follow state, videos with views); a video with its comments; your own videos in TikTok Studio |
| `tt_upload_video` | Post a video (public link or data, up to 250 MB) with a caption through TikTok Studio |
| `tt_comment`, `tt_like`, `tt_save_video` | Comment or reply; like / unlike; add to / remove from Favorites |
| `tt_follow` | Follow / unfollow |
| `tt_search` | Accounts and videos (top, users or videos) |
| `tt_notifications` | Activity: all, likes, comments, mentions or followers |
| `tt_switch_account` | Switch between the TikTok accounts added to the login |
| `tt_upload_video` options | `privacy`, `allow_comments`, `schedule_at` (app 4.10.0+) |
| `tt_studio_comments`, `tt_analytics` | TikTok Studio's comment manager and analytics (app 4.10.0+) |
| `tt_message_requests`, `tt_respond_message_request` | Message requests; accept / delete (app 4.10.0+) |

### LinkedIn tools (app 4.7.0+, LinkedIn accounts)

LinkedIn accounts (**+ Add Account → LinkedIn**) have the same shared tools (`li_look`, `li_screenshot`, `li_open`,
`li_back`, `li_scroll`, `li_click`, `li_type`, `li_press_key`) and these ready-made ones:

| Tool | What it does |
|---|---|
| `li_feed`, `li_read_post` | Home feed (promoted posts left out); a post with its comments |
| `li_create_post` | Post text with an optional photo / video, as yourself or as a company Page you manage |
| `li_comment`, `li_react`, `li_repost` | Comment or reply; like / celebrate / support / love / insightful / funny; repost (with or without your text) |
| `li_list_chats`, `li_read_chat`, `li_send_message` | Messaging: conversations, messages, send (text or file; to a chat or a profile) |
| `li_profile`, `li_company` | A person (headline, about, experience, education, buttons); a company Page's About |
| `li_connect`, `li_invitations`, `li_respond_invitation` | Send an invitation (optional note); received invitations; accept / ignore |
| `li_follow` | Follow / unfollow a person or a company Page |
| `li_search`, `li_read_job` | People, companies, jobs, posts, groups; one job's full description |
| `li_notifications` | Notifications with links |
| `li_feed` `from` | One person's or Page's recent posts (app 4.10.0+) |
| `li_create_post` options | `photo_urls`, `document_url` (PDF carousel), `visibility`, `when` (scheduled) (app 4.10.0+) |
| `li_comment` / `li_react` `as_page` | Comment or react as a company Page you administer (app 4.10.0+) |
| `li_page_admin` | A Page's dashboard, analytics, followers, visitors, activity, posts (app 4.10.0+) |
| `li_sent_invitations`, `li_withdraw_invitation` | Sent invitations; take one back (app 4.10.0+) |

`read_chat` returns `chat_id` (the chat's name, which is what every tool takes as `chat`) and a `message_id` for every
message; the three message tools use that id. They follow the same **Allow sending messages** switch but do not use
up the daily message limit. Editing and deleting open the chat to use WhatsApp's own message menu, which marks the
chat as read; reacting does not open it.

The relay only offers the tools the app reports it can run (the app sends its `capabilities` with each check-in), so
an older app is never shown a tool it would refuse, and the relay and the app can be updated separately.

Sending is off until you turn on **Allow sending messages** in the app, and is limited per day (50 by default).
A retried identical send within 5 minutes is joined to the first one (not sent twice), and the app never starts or
finishes a command more than 3 minutes after receiving it.

## Hide numbers from AI (owner only)

In Vercel → the relay project → **Settings → Environment Variables**, add `PRIVATE_NUMBERS` with the WhatsApp numbers
Claude must never see, separated by commas (e.g. `+92 300 1234567, 923331112222`), choose **Sensitive/Secret**,
save, then **Redeploy**. Remove a number (or the variable) and redeploy to show it again.

- Claude never sees a hidden number: it is missing from `get_status`, every command for it answers
  "No account named …", and its chats are removed from `check_unanswered` (the report posted in the group is unchanged).
- The number is matched by the WhatsApp account's own phone number, read from WhatsApp in the app, so renaming the
  number in the app changes nothing. The app sends only a fingerprint (SHA-256) of it, never the number.
- While the list is set, a number whose own phone number is not known yet (loading, logged out) is hidden too, and an
  app older than v4.1.0 gets no access at all.
- Nobody at the PC can change this: the list is not in the app or its files, and the app's relay address is fixed.
  Only people who can edit this Vercel project can. (Limit: someone who rebuilds or patches the app itself could make
  it lie about which number a result came from. The app enforces the list too, as a second guard.)

## Deploy on Cloudflare Workers (free plan, recommended)

No database needed: the relay keeps its data in one Cloudflare Durable Object (`worker/index.js`,
`lib/persisted-store.js`). PCs check in every 15 s when idle and every 2 s while Claude is active, which stays well
inside the free plan's daily limits for a handful of PCs.

1. Create a free Cloudflare account, then **Workers & Pages → Create → Import a repository** and pick this repository.
   The Worker uses Workers AI (the `[ai]` binding in `wrangler.toml`) for voice-to-text and text-to-speech; it is
   included in the free plan's daily allowance.
2. Leave the settings as they are: Cloudflare reads `wrangler.toml` (name `wam-mcp-relay`) and deploys with
   `npx wrangler deploy`. Every push to `main` deploys again by itself.
3. The relay's address is shown after the first deploy, e.g. `https://wam-mcp-relay.<your-subdomain>.workers.dev`.
   Open `<address>/health`: it should show `"ok":true`.
4. Optional: **Settings → Variables and Secrets → Add** `PRIVATE_NUMBERS` as a **Secret** (numbers hidden from AI).
   Saving it redeploys.

The app has the relay address built in, so the app needs a version with the new address; then add the Claude
connector again with `<address>/mcp`.

Test locally: `npx wrangler dev`, then `BASE=http://127.0.0.1:8787 node test/e2e-live.mjs`.

## Deploy on Vercel (free Hobby plan)

Note: on the Hobby plan Vercel pauses the project when its monthly limits run out (4 hours of processor time),
which a few PCs checking in all month can reach. Cloudflare (above) has no such monthly limit.

1. Vercel → **Add New… → Project** → import this repository (`whatsapp-multi-relay`). Vercel deploys `main`, and
   every push to `main` deploys again by itself.
2. **Project Name:** for example `wam-mcp-relay`. Your relay address is then `https://wam-mcp-relay.vercel.app`
   (Vercel shows it after the deploy; if the name is taken, it adds something to it).
3. **Root Directory:** leave it as it is (the relay is at the top of this repository). Framework preset: *Other*.
   Leave the build settings empty.
4. **Environment Variables:** `MONGODB_URI` = the same MongoDB Atlas connection string the dashboard uses
   (in the PC's `.env` or in Railway's variables).
5. **Deploy.** Open `https://<your-project>.vercel.app/health`: it should show `"database": true`.

MongoDB Atlas must accept connections from Vercel: Atlas → *Network Access* → `0.0.0.0/0` (Railway already needs
the same). The relay uses its own database, `wam_mcp_relay`, and never touches the dashboard's data.

Optional variables: `MONGODB_DB` (database name), `PUBLIC_URL` (if you use your own domain), `MAX_DEVICES` (default 1000),
`ALLOWED_REDIRECT_HOSTS` (extra OAuth callback hosts, comma separated).

## Connect Claude

1. In the app: ⚙ Settings → **AI control** → enter your relay address → tick *Turn on AI control* → **Save**.
   The status turns green.
2. In Claude: **Settings → Connectors → Add custom connector** → URL `https://<your relay>/mcp` (the app shows it,
   with a Copy button) → **Add** → **Connect**.
3. On the page that opens, paste the token (app: **Copy token**) → **Allow**.

Clients that can send a fixed header can also use `Authorization: Bearer <app token>` directly.

## Usage on the free plan

Each check-in is one short function call (about 260,000 a month with the app running all the time, under the 1 million
included). A tool call waits for the app (usually 2-10 s). After 45 s the relay answers "still running" and Claude picks up the
result with `get_result` (a send that has to reload WhatsApp can take a minute).
Vercel's Hobby plan is for personal, non-commercial use.

## Test

```bash
npm install
npm test   # in-memory store; set TEST_MONGODB_URI to run the same test against a real MongoDB
```

## Pictures, reading files, editing messages and active status (app 4.12.0+)

- `make_picture` designs a picture post on the PC (headline, caption, a photo, a logo, a footer band, a watermark) and answers
  with the picture and a `picture_id`. `picture_id` works wherever `video_id` does (posts, scheduled posts, web messages,
  `send_media`, `post_status`), and `photo_urls` take picture / video ids for carousels.
- `read_file` reads a picture or a document (PDF, Word, PowerPoint, Excel words, text) from a link; scanned PDFs come back
  as pictures of their first pages. `get_media` now reads WhatsApp documents the same way.
- `fb_chat_media`, `ig_chat_media`, `li_chat_media`, `tt_chat_media` list the pictures and files in a chat, for `read_file`.
- `fb_edit_message`, `ig_edit_message`, `li_edit_message` edit one of your own recent messages (TikTok has no editing).
- `active_status` (WhatsApp's last seen and online) and `fb_`, `ig_`, `li_`, `tt_active_status` show or turn active status on / off.
