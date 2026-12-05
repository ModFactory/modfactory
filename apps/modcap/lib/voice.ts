/**
 * TODO(voice): narrated capture is not wired up yet.
 *
 * Plan:
 * 1. On Start flow, create an offscreen document (chrome.offscreen, reason USER_MEDIA)
 *    and add the "offscreen" permission to wxt.config.ts.
 * 2. In it, getUserMedia({ audio: true }) and run speech-to-text. Options:
 *    - Web Speech API (webkitSpeechRecognition): free, but sends audio to Google and
 *      may not run in an offscreen document. Needs a spike.
 *    - Record with MediaRecorder, upload audio as a blob, transcribe server-side with a
 *      local model (whisper.cpp). Keeps the "no AI keys" promise. Needs a server endpoint.
 * 3. Post each utterance to the background as a `transcript` TabEvent
 *    ({ type: 'transcript', text, ts, tEnd }) so it lands on the same timeline.
 *
 * Mic permission prompts can't be shown from a service worker or offscreen page, so
 * the first-time prompt likely needs a visible extension page (e.g. the popup or a tab).
 */
export const VOICE_CAPTURE_AVAILABLE = false
