/**
 * /connect?code=482913 — one-click ModCap setup.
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

/** ModCap "MC" mark, inlined so the page has no asset dependencies. Source: brand/modcap-mark.svg */
const MODCAP_MARK = `<svg class="mark" viewBox="0 0 690 405" fill="currentColor" aria-hidden="true"><g transform="translate(0.000000,405.000000) scale(0.100000,-0.100000)"><path d="M0 2025 l0 -2025 625 0 625 0 2 1141 3 1140 781 -803 c430 -442 810 -831 845 -866 80 -79 176 -144 265 -179 96 -37 219 -38 315 -2 120 46 193 105 460 374 140 141 255 260 257 265 2 5 -656 677 -1463 1494 l-1466 1486 -625 0 -624 0 0 -2025z M2850 3386 l0 -624 743 -733 c408 -403 1003 -992 1322 -1309 319 -317 612 -607 651 -643 l71 -67 631 0 632 0 0 565 0 565 -311 0 -310 0 -522 508 c-287 279 -661 643 -830 807 l-308 300 1140 3 1141 2 0 625 0 625 -2025 0 -2025 0 0 -624z"/></g></svg>`

export const connect = new Hono()

connect.get('/', (c) => {
  const code = c.req.query('code')?.trim()
  const participant = code ? domain.findParticipantByCode(code) : undefined
  const project = participant ? domain.getProject(participant.projectId) : undefined

  const cfg: ConnectConfig = {
    v: 1,
    serverUrl: config.publicUrl,
    ...(project && { project: { id: project.id, name: project.name } }),
    ...(participant && {
      participant: { name: participant.name, role: participant.role },
      code: participant.code,
    }),
  }
  const installUrl = config.modcapInstallUrl
  const build = installUrl ? null : findModcapBuild()

  return c.html(html`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="${CONNECT_META_NAME}" content="${JSON.stringify(cfg)}" />
  <title>Connect ModCap · ModFactory</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>
    :root { color-scheme: light dark; --accent: #7c5cff; font-family: ui-sans-serif, system-ui, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: Canvas; }
    main { max-width: 440px; padding: 2.5rem; border: 1px solid color-mix(in srgb, CanvasText 15%, transparent); border-radius: 16px; }
    .mark { display: block; height: 2rem; width: auto; margin-bottom: 1.25rem; }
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
      : html`<p class="who">${code ? 'That code was not found. Ask your ModFactory admin for a new link.' : 'No participant code in this link.'}</p>`
  }
  <div id="status" class="status"><span class="dot"></span><span id="status-text">Looking for ModCap…</span></div>
  <button id="connect" hidden ${participant ? '' : 'disabled'}>Connect</button>
  <div id="install" hidden>
    <p>ModCap is not installed, or it is disabled. Install it, or turn it on in <code>chrome://extensions</code>, then reload this page.</p>
    ${
      installUrl
        ? html`<a class="btn" href="${installUrl}" target="_blank" rel="noopener">Install ModCap</a>`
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
      $('status-text').textContent = 'ModCap ' + e.data.version + ' detected' + (e.data.linked ? ' (already linked: connecting again will relink it)' : '');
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
