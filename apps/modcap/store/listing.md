# ModCap: Chrome Web Store submission

Everything the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole) asks for, ready to paste. Keep it in step with `../wxt.config.ts`: a permission added there needs a justification here, and a new data type needs a new disclosure and a line in `privacy-policy.md`.

## Package

```sh
npm run build:modcap        # from the repo root: builds and zips
```

Upload `apps/modcap/dist/modcap-<version>-chrome.zip`. Every upload needs a higher `version` in `wxt.config.ts` than the last one the store accepted.

## Store listing tab

**Name** (from the manifest): ModCap

**Summary** (from the manifest, 132 characters max): Record real workflows in legacy web apps: clicks, screens, API calls and narration in sync, ready for your AI to turn into specs.

**Category:** Developer Tools

**Language:** English

**Description:**

```text
ModCap records how the people who use a web application really work, so the team modernizing it can see it, not guess at it.

It is the browser half of ModFactory, which your team runs on its own server. Someone on that team sends you a connect link. You open it in Chrome to link ModCap, open the app you use every day, and click Start recording. Then do your work as usual, and say out loud what you are doing and why.

While you record, ModCap captures, in that tab only:
• the pages you visit, what you click and what you type (passwords, card numbers and other sensitive fields are never recorded)
• the requests the app makes to its server, with their data (login headers and cookies are never recorded)
• screenshots as the page changes
• your narration, if you allow the microphone

A bar at the bottom of the page shows that you are recording, with a Stop recording button. Each recording goes only where you choose: a ModFactory project you were invited to (you can be linked to several), or a folder on your computer. Nothing goes to the makers of ModCap or to anyone else, and there is no tracking or advertising.

Your team's AI then turns each recording sent to ModFactory into steps, business rules, pain points and diagrams for rebuilding the app.

No ModFactory server? Record without one: ModCap saves each recording as a folder with a page that steps through it in any browser, the data as JSON, and PNG screenshots. Learn more at https://modfactory.dev
```

**Graphic assets** (in `assets/`, exported from the Illustrator sources in `brand/`; the extension's own icons in `public/icon/` and `brand/modcap-icon.svg` are drawn from `brand/store-icon-128.ai`):

| Asset                         | File                             | Status                                     |
| ----------------------------- | -------------------------------- | ------------------------------------------ |
| Store icon, 128×128           | `assets/store-icon-128.png`      | Ready (96×96 artwork, transparent padding) |
| Small promo tile, 440×280     | `assets/small-promo-440x280.png` | Ready                                      |
| Screenshots, 1280×800, 1 to 5 | not made yet                     | **To do:** see below                       |
| Marquee promo tile, 1400×560  | —                                | Optional, skip                             |

Screenshots to take (1280×800, a real app with demo data, nothing confidential):

1. The popup after linking: participant name, project, **Start recording**.
2. A page being recorded, with the recording bar at the bottom.
3. A processed flow in the ModFactory console (findings or the diagrams tab).
4. Optional: the microphone setup window.

**Official URL:** none (needs a Search Console verified domain). **Homepage URL:** https://modfactory.dev. **Support URL:** https://github.com/ModFactory/modfactory/issues

## Privacy tab

**Single purpose:**

```text
Record a person's use of a web application (pages, clicks, form input, the page's network requests, screenshots and optional voice narration) while they choose to, and send it to the ModFactory project their team linked, or save it as files on their own computer, so the application can be documented and modernized.
```

**Permission justifications:**

| Permission                   | Justification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                    | Saves each linked ModFactory project's server address and access token, the microphone the user chose, a link to their last recording, which capture requests it has already shown, the state of the recording in progress (so it survives a service worker restart), and recorded events not yet sent. A recording the user chose to save on their computer waits in the extension's IndexedDB until they write it to a folder they pick (File System Access, no extra permission), then is deleted. Nothing is stored about pages outside a recording.      |
| `scripting`                  | Injects ModCap's own bundled content scripts into tabs that were already open when ModCap was installed or updated, and into a tab when the user starts recording in it, so recording works without reloading the page. No remote code is injected.                                                                                                                                                                                                                                                                                                           |
| `offscreen`                  | Writes out the user's spoken narration during a recording. A service worker cannot use getUserMedia, so an offscreen document with reason USER_MEDIA holds the microphone stream and transcribes it on the user's computer; only the text is kept.                                                                                                                                                                                                                                                                                                            |
| `alarms`                     | Checks the linked ModFactory server about once a minute for capture requests: the user's admin can ask them to record a task. ModCap shows the number of open requests on its toolbar badge and opens a window for a new one. Nothing is sent from pages; only the server is contacted.                                                                                                                                                                                                                                                                       |
| Host permission `<all_urls>` | ModCap records the user's own line-of-business web app, which can be on any domain, including internal hosts and localhost, so the domains cannot be listed in advance. The content scripts must run at document_start to see the page's first network requests, and captureVisibleTab needs host access for screenshots. Outside a recording, the scripts only check whether the tab is being recorded and discard everything. The same script recognizes the user's self-hosted ModFactory server's connect page, whose address is also unknown in advance. |

**Remote code:** No, I am not using remote code. (All JavaScript is in the package. ModCap sends data to the user's server but never loads code from it. The extension pages' CSP adds `'wasm-unsafe-eval'` for ONNX Runtime's WebAssembly, which is in the package too, along with the Whisper speech model it runs: ModCap uses them to transcribe narration on the user's computer, so no audio is ever sent or stored.)

**Data usage:** tick these. ModCap records whatever the recorded app shows and the user types, so disclose broadly:

- [x] Personally identifiable information (form input such as names and emails, transcribed narration, participant name)
- [x] Web history (pages visited during a recording)
- [x] User activity (clicks, typed input, the page's network requests)
- [x] Website content (page text, screenshots, request and response data)
- [ ] Authentication information (passwords, login headers and cookies are excluded)
- [ ] Others: leave unticked unless the apps your customers record are known to hold health, financial or personal communications. Then tick those too.

Certify all three: not sold to third parties outside the approved use cases; not used or transferred for purposes unrelated to the single purpose; not used to determine creditworthiness or for lending.

**Privacy policy URL:** https://github.com/ModFactory/modfactory/blob/main/apps/modcap/store/privacy-policy.md (it must be committed and pushed first).

## Distribution tab

**Visibility:** Unlisted is the better fit to start. Only people with the link can install it, the setup wizard can hand out that link, and it can be made public later without a new review. Public makes it searchable.

**Regions:** all.

## Test instructions (for the reviewer)

Reviewers need a ModFactory server they can reach from the internet, or they cannot get past linking. Run one (for example `npm start` behind an HTTPS tunnel), create a project, add a participant, click **Invite** and copy the link. Connect links work once, so add two or three participants and give one link each, in case a reviewer uses one up. Fill in:

```text
ModCap needs a ModFactory server, which customers host themselves. We have set one up for review:

1. Click the ModCap icon, paste this connect link and click Link:
   <connect link 1>   (spare links, if one says it was already used: <connect link 2>, <connect link 3>)
2. Open any website, for example https://example.com, click the ModCap icon, then Start recording.
3. Allow the microphone if you want to test narration, click around the page, then click Stop recording at the bottom of the page.
4. To see the result, sign in to <https://review-server-address> as <email> / <password> and open the flow.
```

Keep that server working until the review is done. It can take a few days to a few weeks, because broad host permissions get an in-depth review. Links expire after 7 days, so if the review runs longer, invite again and update the instructions.

## Published

ModCap is public at https://chromewebstore.google.com/detail/modcap/olcepjgfoocjaeilbonmdcllamiepfpe (0.2.2 approved first, then 0.4.0). The setup wizard, the `/connect` page and the README send people there (`MODCAP_STORE_URL` in `packages/shared`, overridable with `MODFACTORY_MODCAP_INSTALL_URL`), and still offer the server's own zip for installs without the store.

- Updates: bump `version`, run `npm run build:modcap` and upload the zip. Chrome updates installed copies on its own. A store copy and an unpacked copy have different extension IDs, so they are separate installs: a participant switching from one to the other has to link again.
