# ModCap privacy policy

_Last updated: 11 December 2026_

ModCap is a Chrome extension for [ModFactory](https://modfactory.dev). It records how a person uses a web application, while they choose to, so that their team can understand and modernize that application. This policy explains what ModCap collects, where it goes, and how to stop it.

## In short

- ModCap does nothing until you link it to a ModFactory project with an invite link your team gave you and confirm, or choose to record without ModFactory, saving recordings on your own computer.
- It records only while you are recording a flow, and only in the tab you started it in (plus tabs opened from that tab). A recording bar at the bottom of the page and a **REC** badge on the ModCap icon show when it is recording.
- What it records goes **only where you choose for each recording**: a ModFactory project you linked, or a folder on your own computer. A ModFactory server is run by your organization, or whoever invited you. Recordings do not go to the makers of ModCap or to anyone else.
- ModCap has no analytics or tracking, and no advertising. It does not sell or share data.

## What ModCap records during a flow

When you start a flow, ModCap records, in that tab:

- **Pages:** the address and title of each page you visit.
- **Clicks:** what you clicked, with its visible label or text.
- **Form input:** what you typed or chose in form fields. Fields that look sensitive are never recorded: password fields, card number and security code fields, one-time codes, and fields whose name suggests a password, secret, PIN, token or social security number.
- **Network requests made by the page:** address, method, status, timing, and request and response bodies (up to 64 KB each). These headers are never recorded: `Authorization`, `Cookie`, `Set-Cookie`, `Proxy-Authorization`, `X-Api-Key`.
- **Screenshots** of the visible tab as the page changes.
- **What you say**, if you allow ModCap to use your microphone in Chrome, so you can describe what you are doing out loud. ModCap writes out what you said with a speech model that comes with ModCap and runs on your computer, and keeps only the words. Your voice is never sent anywhere or saved: each few seconds of audio is discarded as soon as it has been written out.

When no flow is being recorded, ModCap's page script sees requests briefly as a page loads, so it can tell whether that tab is being recorded. It then discards them. Nothing is stored or sent.

## What ModCap stores in your browser

- For each ModFactory project you linked: the server's address, your participant name and an access token for it (Chrome local extension storage).
- The state of the flow you are recording, so a recording survives a browser restart.
- Recorded events not yet sent to the server. They are kept in session storage and are cleared when Chrome closes.
- A recording you chose to save on your computer, until you save it to a folder or discard it (the extension's IndexedDB storage), and which folder you saved in last. After it is saved, ModCap deletes its own copy.

## Where data goes

A recording saved on your computer goes only into the folder you pick, as files: a page to view it, the data as JSON (with what you said, as text) and screenshots. ModCap sends nothing anywhere for it. Anything you do with those files afterwards is up to you.

A recording for a ModFactory project goes only to that project's server address, over the connection that address uses. Use an `https://` address for any server that is not on your own computer. The people who run that server decide how long recordings are kept and who can see them. Ask them about access or deletion. The makers of ModCap do not receive or have access to this data unless they run that server.

ModCap does not use data for advertising or creditworthiness, and does not sell it or transfer it to third parties. Data is used only to record flows for your ModFactory server or your own files, which is ModCap's single purpose.

## How to stop

- Click **Stop recording** on the page or in the ModCap popup to end a flow.
- Click **Unlink** in the ModCap popup to remove a project, or remove the extension in `chrome://extensions`. Removing it deletes everything ModCap stores in your browser, including recordings not yet saved to a folder. Folders you saved recordings to stay on your computer.
- To remove microphone access, go to Chrome **Settings > Privacy and security > Site settings > Microphone**.

## Changes

If this policy changes, the new version will be published at this address with a new date.

## Contact

Questions: open an issue at <https://github.com/ModFactory/modfactory/issues>.
