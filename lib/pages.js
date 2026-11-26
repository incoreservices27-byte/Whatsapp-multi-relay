import { escapeHtml as e } from './util.js';

const STYLE = `
:root{--bg:#f3f5f4;--card:#fff;--text:#111b21;--muted:#54656f;--line:#d9dee2;--accent:#008069;--accent-text:#fff;--error:#b42318;--error-bg:#fdecea}
@media (prefers-color-scheme:dark){:root{--bg:#0b141a;--card:#111b21;--text:#e9edef;--muted:#8696a0;--line:#2a3942;--accent:#00a884;--accent-text:#0b141a;--error:#f97066;--error-bg:#3a1d1b}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px}
main{background:var(--card);border:1px solid var(--line);border-radius:14px;max-width:460px;width:100%;padding:28px}
h1{font-size:20px;margin:0 0 8px}p{margin:0 0 14px;color:var(--muted)}b{color:var(--text)}
label{display:block;font-weight:600;margin:18px 0 6px}
input[type=password],input[type=text]{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--text);font:15px ui-monospace,Consolas,monospace}
input:focus{outline:2px solid var(--accent);outline-offset:1px}
.row{display:flex;gap:10px;margin-top:20px}button{flex:1;padding:11px;border-radius:8px;border:1px solid var(--line);background:transparent;color:var(--text);font-weight:600;font-size:15px;cursor:pointer}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-text)}
.error{background:var(--error-bg);color:var(--error);padding:10px 12px;border-radius:8px;margin:14px 0 0;font-size:14px}
ol{color:var(--muted);padding-left:20px;margin:0 0 6px}code{font:14px ui-monospace,Consolas,monospace;word-break:break-all;color:var(--text)}
.small{font-size:13px}`;

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${e(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;

export function authorizePage({ params, clientName, redirectHost, error }) {
  const hidden = Object.entries(params).map(([k, v]) => `<input type="hidden" name="${e(k)}" value="${e(v)}">`).join('');
  return page('Connect WhatsApp Multi Manager', `
<h1>Connect WhatsApp Multi Manager</h1>
<p><b>${e(clientName)}</b> (${e(redirectHost)}) wants to use your WhatsApp numbers through the app on your PC: read chats and send messages.</p>
<ol class="small"><li>In the app open <b>Settings → AI control</b> and turn it on.</li><li>Click <b>Copy token</b> and paste it here.</li></ol>
<form method="post" action="authorize" autocomplete="off">${hidden}
<label for="token">App token</label>
<input id="token" name="token" type="password" placeholder="wam_..." required autofocus spellcheck="false">
${error ? `<div class="error" role="alert">${e(error)}</div>` : ''}
<div class="row"><button type="submit" name="decision" value="deny" formnovalidate>Cancel</button><button class="primary" type="submit" name="decision" value="allow">Allow</button></div>
</form>`);
}

export function messagePage(title, message) {
  return page(title, `<h1>${e(title)}</h1><p>${e(message)}</p>`);
}

export function homePage(base, dbReady) {
  return page('WhatsApp Multi Manager relay', `
<h1>WhatsApp Multi Manager relay</h1>
<p>Lets Claude control the WhatsApp Multi Manager app on your PC. The app checks in here; nothing connects into the PC.</p>
<label>Connector URL for Claude</label><p><code>${e(base)}/mcp</code></p>
<p class="small">Claude → Settings → Connectors → Add custom connector → paste the URL → Connect → paste the token from the app.</p>
${dbReady ? '' : '<div class="error">The database is not set up yet: add MONGODB_URI in the Vercel project settings (Environment Variables) and redeploy.</div>'}`);
}
