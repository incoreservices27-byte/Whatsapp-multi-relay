// Photos, voice notes and other media for Claude.
// - get_media answers: a photo is shown to Claude as an image; a voice note or audio is turned into text with
//   Cloudflare Workers AI's speech-to-text (Whisper), because Claude cannot listen to audio; a video gives its preview
//   picture, caption and length (Claude cannot watch video); a document is described.
// - send_voice: text is turned into speech (an MP3) with Workers AI's text-to-speech (MeloTTS).
// Workers AI is the Cloudflare Worker's "AI" binding (wrangler.toml). It is free within Cloudflare's daily
// allowance. On other hosting (no binding) transcripts and spoken text are not available; everything else works.

const STT_MODELS = ['@cf/openai/whisper-large-v3-turbo', '@cf/openai/whisper'];
const TTS_MODEL = '@cf/myshell-ai/melotts';
export const TTS_LANGUAGES = ['en', 'es', 'fr', 'zh', 'ja', 'ko'];
const FALLBACK_MAX_BASE64 = 1_400_000; // about 1 MB of audio

const ai = () => globalThis.__wamAi || null;

/** Text of a voice note or audio (base64). Returns { text, language } or { error }. */
export async function transcribe(base64) {
  const run = ai();
  if (!run) return { error: 'Turning voice into text needs the Cloudflare relay (Workers AI).' };
  try {
    const out = await run.run(STT_MODELS[0], { audio: base64 });
    return { text: String(out?.text || '').trim(), language: out?.transcription_info?.language || null };
  } catch (first) {
    try {
      // The older model takes the audio as a list of numbers (8 bytes each in memory), so only short audio goes this way.
      if (base64.length > FALLBACK_MAX_BASE64) throw first;
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const out = await run.run(STT_MODELS[1], { audio: Array.from(bytes) });
      return { text: String(out?.text || '').trim(), language: null };
    } catch (second) {
      return { error: 'Turning voice into text failed: ' + String(second?.message || first?.message || second).slice(0, 200) };
    }
  }
}

/** Speech for a text (an MP3, base64). Returns { data } or { error }. */
export async function speak(textToSay, language = 'en') {
  const run = ai();
  if (!run) return { error: 'Spoken messages need the Cloudflare relay (Workers AI).' };
  try {
    const out = await run.run(TTS_MODEL, { prompt: textToSay, lang: TTS_LANGUAGES.includes(language) ? language : 'en' });
    const data = typeof out === 'string' ? out : out?.audio;
    if (!data || typeof data !== 'string') return { error: 'Text-to-speech gave no audio.' };
    return { data };
  } catch (e) {
    return { error: 'Text-to-speech failed: ' + String(e?.message || e).slice(0, 200) };
  }
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

/** The MCP answer for get_media: images as images, voice as text. */
export async function mediaAnswer(v) {
  const about = {
    kind: v.kind,
    type: v.type,
    mimetype: v.mimetype || null,
    filename: v.filename || null,
    size_kb: v.size ? Math.round(v.size / 1024) : null,
    seconds: v.seconds || null,
    caption: v.caption || null,
  };
  const content = [];
  const mime = String(v.mimetype || '').split(';')[0].trim();
  if (v.kind === 'image' && v.data && IMAGE_TYPES.includes(mime)) {
    content.push({ type: 'text', text: JSON.stringify(about, null, 2) });
    content.push({ type: 'image', data: v.data, mimeType: mime });
  } else if ((v.kind === 'voice' || v.kind === 'audio') && v.data) {
    const t = await transcribe(v.data);
    about.transcript = t.error ? null : t.text || '(no speech recognised)';
    if (t.language) about.language = t.language;
    if (t.error) about.note = t.error;
    content.push({ type: 'text', text: JSON.stringify(about, null, 2) });
  } else if (v.kind === 'video') {
    about.note = 'Claude cannot watch videos: this is its small preview picture, caption and length.';
    content.push({ type: 'text', text: JSON.stringify(about, null, 2) });
    if (v.thumbnail) content.push({ type: 'image', data: v.thumbnail, mimeType: 'image/jpeg' });
  } else if (v.kind === 'document' && (v.text !== undefined || v.images)) {
    // Read on the PC (newer app): the document's text, and the pages of a scanned PDF as pictures.
    for (const k of ['read_as', 'pages', 'truncated', 'note']) if (v[k] !== undefined) about[k] = v[k];
    about.text = v.text ?? null;
    content.push({ type: 'text', text: JSON.stringify(about, null, 2) });
    for (const p of Array.isArray(v.images) ? v.images : []) if (p && p.data) content.push({ type: 'image', data: p.data, mimeType: p.mime || 'image/jpeg' });
  } else {
    if (v.tooBig) about.note = 'Too large to pass on; described only.';
    else if (v.kind === 'document') about.note = v.note || 'Documents are described, not passed on (the updated app reads PDFs and documents).';
    content.push({ type: 'text', text: JSON.stringify(about, null, 2) });
    if (v.thumbnail) content.push({ type: 'image', data: v.thumbnail, mimeType: 'image/jpeg' });
  }
  return { content };
}
