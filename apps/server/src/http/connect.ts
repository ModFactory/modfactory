/**
 * /connect?code=mfinv_… — one-click ModCap setup from a participant's one-time connect link.
 *
 * The page carries its config in <meta name="modfactory-config">. ModCap's content
 * script spots the tag, says hello, and on "Connect" asks the user to confirm in an
 * extension-owned window before it saves anything. See docs/ for the threat model.
 */
import { CONNECT_META_NAME, type ConnectConfig, PAGE_MSG } from '@modfactory/shared'
import { Hono } from 'hono'
import { html, raw } from 'hono/html'
import { config } from '../config.ts'
import * as domain from '../domain.ts'
import { findModcapBuild } from '../lib/modcap.ts'

/** ModCap icon, inlined so the page has no asset dependencies. Source: brand/modcap-icon.svg */
const MODCAP_MARK = `<svg class="mark" viewBox="0 0 96.06 96.06" aria-hidden="true"><rect width="96.06" height="96.06" rx="18.2"/><g fill="#d7eff8"><rect y="28.22" width="20.58" height="39.3"/><path d="M51.45 23.54L72.27 44.37C74.26 46.35 74.26 49.57 72.27 51.55L51.45 72.38C49.46 74.37 46.24 74.37 44.26 72.38L23.43 51.55C21.45 49.57 21.45 46.35 23.43 44.37L44.26 23.54C46.24 21.56 49.46 21.56 51.45 23.54Z"/><path d="M96.06 26.8A21.25 21.07 0 1 0 96.06 68.94Z"/></g></svg>`

export const connect = new Hono()

connect.get('/', (c) => {
  const code = c.req.query('code')?.trim()
  // Looking doesn't use the link up: only ModCap's Connect does, so email scanners can't.
  const invite = code ? domain.findInvite(code) : undefined
  const participant = invite?.state === 'ok' ? invite.participant : undefined
  const project = participant ? domain.getProject(participant.projectId) : undefined

  const cfg: ConnectConfig = {
    v: 1,
    serverUrl: config.publicUrl,
    ...(project && { project: { id: project.id, name: project.name } }),
    ...(participant && {
      participant: { name: participant.name, role: participant.role },
      // The link's own secret: ModCap sends it back once, when the participant clicks Connect.
      code,
    }),
  }
  const installUrl = config.modcapInstallUrl
  const build = findModcapBuild()

  return c.html(html`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="${CONNECT_META_NAME}" content="${JSON.stringify(cfg)}" />
  <title>Connect ModCap · ModFactory</title>
  <link rel="icon" type="image/png" href="/favicon.png" />
  <style>
    :root { color-scheme: light dark; --accent: #7c5cff; font-family: ui-sans-serif, system-ui, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: Canvas; }
    main { max-width: 440px; padding: 2.5rem; border: 1px solid color-mix(in srgb, CanvasText 15%, transparent); border-radius: 16px; }
    .mark { display: block; width: 2.5rem; height: 2.5rem; margin-bottom: 1.25rem; }
    h1 { margin: 0 0 .25rem; font-size: 1.4rem; } .muted { opacity: .7; }
    .who { margin: 1.25rem 0; padding: 1rem; border-radius: 12px; background: color-mix(in srgb, var(--accent) 12%, transparent); }
    .status { display: flex; gap: .5rem; align-items: center; margin: 1rem 0; }
    .dot { width: .6rem; height: .6rem; border-radius: 50%; background: #aaa; }
    .ok .dot { background: #22c55e; } .bad .dot { background: #ef4444; }
    button, .btn { font: inherit; padding: .7rem 1.2rem; border-radius: 10px; border: 0; background: var(--accent); color: white; cursor: pointer; text-decoration: none; display: inline-block; }
    button[disabled] { opacity: .5; cursor: default; } code { font-size: .9em; }
    .steps { padding-left: 1.2rem; line-height: 1.7; } .steps li { margin: .25rem 0; }
    [hidden] { display: none !important; }
  </style>
</head>
<body>
<main>
  ${raw(MODCAP_MARK)}
  <h1>Connect ModCap</h1>
  <p class="muted">Link this browser to ModFactory at <code>${config.publicUrl}</code></p>
  ${
    participant && project
      ? html`<div class="who"><strong>${participant.name}</strong>${participant.role ? html` · ${participant.role}` : ''}<br /><span class="muted">${project.name}</span></div>`
      : html`<p class="who">${!invite ? 'This link is incomplete. Ask your ModFactory admin for a new one.' : invite.state === 'ok' ? '' : domain.INVITE_PROBLEM[invite.state][0]}</p>`
  }
  <div id="status" class="status"><span class="dot"></span><span id="status-text">Looking for ModCap…</span></div>
  <button id="connect" hidden ${participant ? '' : 'disabled'}>Connect</button>
  <div id="install" hidden>
    <p>ModCap is not installed, or it is disabled. Install it, or turn it on in <code>chrome://extensions</code>, then reload this page.</p>
    ${
      installUrl
        ? html`<a class="btn" href="${installUrl}" target="_blank" rel="noopener">Install ModCap from the Chrome Web Store</a>
              <p class="muted">This page notices when ModCap is installed.</p>
              ${build?.zipPath ? html`<p class="muted">Can't use the Chrome Web Store? <a href="/downloads/modcap.zip" download>Download ModCap ${build.version}</a>, unzip it, then in <code>chrome://extensions</code> turn on <strong>Developer mode</strong> and click <strong>Load unpacked</strong>.</p>` : ''}`
        : build?.zipPath
          ? html`<a class="btn" href="/downloads/modcap.zip" download>Download ModCap ${build.version}</a>
              <ol class="steps">
                <li>Open the downloaded zip so it unpacks into a folder.</li>
                <li>Open <code>chrome://extensions</code> in a new tab.</li>
                <li>Turn on <strong>Developer mode</strong>, top right.</li>
                <li>Click <strong>Load unpacked</strong> and choose the unpacked folder.</li>
              </ol>
              <p class="muted">This page notices when ModCap is installed.</p>`
          : html`<p class="muted">ModCap isn't built on this server. Run <code>npm run build:modcap</code>.</p>`
    }
  </div>
  <p id="result" hidden></p>
</main>
<script type="module">
  const MSG = ${raw(JSON.stringify(PAGE_MSG))};
  const $ = (id) => document.getElementById(id);
  let detected = false;

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.source !== 'modcap') return;
    if (e.data.type === MSG.hello) {
      detected = true;
      $('status').className = 'status ok';
      // ModCap 0.4 keeps every project it is invited to; older versions hold one link.
      const [major, minor] = String(e.data.version).split('.').map(Number);
      const keepsSeveral = major > 0 || minor >= 4;
      $('status-text').textContent = 'ModCap ' + e.data.version + ' detected' + (e.data.linked ? (keepsSeveral ? ' (linked to another project: connecting adds this one)' : ' (already linked: connecting again will relink it)') : '');
      $('connect').hidden = false;
      $('install').hidden = true;
    }
    if (e.data.type === MSG.connectResult) {
      $('result').hidden = false;
      $('result').textContent = e.data.ok
        ? 'Connected as ' + e.data.participantName + '. You can close this tab.'
        : (e.data.error || 'Not connected.');
      $('connect').disabled = !!e.data.ok;
    }
  });

  const ping = () => window.postMessage({ source: 'modfactory-page', type: MSG.ping }, location.origin);
  ping();
  // Keep asking: ModCap injects itself into open tabs when it's installed.
  setInterval(() => { if (!detected) ping(); }, 1000);
  setTimeout(() => {
    if (detected) return;
    $('status').className = 'status bad';
    $('status-text').textContent = 'Not installed or disabled';
    $('install').hidden = false;
  }, 1200);

  $('connect').addEventListener('click', () => {
    window.postMessage({ source: 'modfactory-page', type: MSG.connect }, location.origin);
  });
</script>
</body>
</html>`)
})
