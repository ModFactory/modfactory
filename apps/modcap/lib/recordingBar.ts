/**
 * The floating bar on the page being recorded: a timer, a reminder to talk out loud, and a
 * Stop recording button, so nobody has to find the toolbar icon. Lives in a closed shadow
 * root so the page's CSS can't touch it, and its clicks are never captured.
 */
const CSS = `
:host { all: initial; }
.bar {
  position: fixed; z-index: 2147483647; right: 16px; bottom: 16px;
  display: flex; flex-direction: column; gap: 8px; max-width: 300px;
  padding: 12px 14px; border-radius: 14px;
  background: #15151cf2; color: #ececf1; border: 1px solid #ffffff1f;
  box-shadow: 0 12px 32px #0000004d;
  font: 13px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
}
.top { display: flex; align-items: center; gap: 8px; }
.dot { width: 9px; height: 9px; border-radius: 50%; background: #ef4444; animation: p 1.2s infinite; }
@keyframes p { 50% { opacity: .3 } }
.title { font-weight: 650; }
.time { margin-left: auto; font: 600 12px ui-monospace, Menlo, monospace; color: #9a9aab; }
.tip { color: #c9c9d6; }
.min { all: unset; cursor: pointer; color: #9a9aab; font-size: 16px; line-height: 1; padding: 0 2px; }
.stop {
  all: unset; cursor: pointer; text-align: center; padding: 8px 12px; border-radius: 9px;
  background: #ef4444; color: white; font-weight: 650;
}
.stop:hover { background: #dc2626; }
.stop[disabled] { opacity: .7; cursor: default; }
.bar.small .tip { display: none; }
.done { color: #22c55e; font-weight: 650; }
.voice { font-size: 12px; color: #9a9aab; }
.voice.ok { color: #22c55e; }
.voice.warn { color: #f59e0b; }
.fix { all: unset; cursor: pointer; color: #a48bff; font-weight: 650; margin-left: 4px; }
[hidden] { display: none !important; }
`

const TIPS = [
  'Talk out loud: what are you doing, and why?',
  'Anything you like about this screen? Say so.',
  'Something slow, confusing or annoying? Tell us.',
  'Got an idea that would make this easier? Say it.',
]

export type VoiceStatus = { tone: 'ok' | 'warn' | 'muted'; text: string; fix?: boolean } | null

export function createRecordingBar(
  onStop: () => Promise<boolean>,
  /** Polled every 2 s while the bar is up. */
  voiceStatus: () => Promise<VoiceStatus>,
  /** Opens ModCap's microphone setup. */
  onFix: () => void,
) {
  let host: HTMLElement | null = null
  let timer: ReturnType<typeof setInterval> | undefined

  const fmt = (ms: number) => {
    const s = Math.max(0, Math.floor(ms / 1000))
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  }

  function show(startedAt: number) {
    if (host || window.top !== window) return
    host = document.createElement('modcap-recording')
    const root = host.attachShadow({ mode: 'closed' })
    root.innerHTML = `<style>${CSS}</style>
      <div class="bar" role="status">
        <div class="top"><span class="dot"></span><span class="title">Recording</span>
          <span class="time">00:00</span><button class="min" title="Make smaller">–</button></div>
        <div class="tip"></div>
        <div class="voice" hidden><span class="voice-text"></span> <button class="fix" hidden>Fix</button></div>
        <button class="stop">Stop recording</button>
      </div>`
    const q = <T extends Element>(sel: string) => root.querySelector(sel) as T
    const bar = q<HTMLElement>('.bar')
    const tip = q<HTMLElement>('.tip')
    const time = q<HTMLElement>('.time')
    const stop = q<HTMLButtonElement>('.stop')
    const voice = q<HTMLElement>('.voice')
    const voiceText = q<HTMLElement>('.voice-text')
    const fix = q<HTMLButtonElement>('.fix')
    fix.addEventListener('click', onFix)
    let n = 0
    const tick = () => {
      if (n++ % 2 === 0)
        void voiceStatus()
          .then((v) => {
            voice.hidden = !v
            if (!v) return
            voiceText.textContent = v.text
            fix.hidden = !v.fix
            voice.className = `voice ${v.tone === 'muted' ? '' : v.tone}`
          })
          .catch(() => {})
      time.textContent = fmt(Date.now() - startedAt)
      tip.textContent = TIPS[Math.floor((Date.now() - startedAt) / 12_000) % TIPS.length] ?? ''
    }
    tick()
    timer = setInterval(tick, 1000)
    q('.min').addEventListener('click', () => bar.classList.toggle('small'))
    stop.addEventListener('click', async () => {
      stop.disabled = true
      stop.textContent = 'Saving your recording…'
      tip.textContent = 'Hang on a few seconds while ModCap saves what you said.'
      bar.classList.remove('small')
      const ok = await onStop()
      if (!ok) {
        stop.disabled = false
        stop.textContent = 'Stop recording'
      }
    })
    ;(document.body ?? document.documentElement).append(host)
  }

  /** Called when capture stops (from here, the popup, or another tab). */
  function hide(saved: boolean) {
    clearInterval(timer)
    if (!host) return
    const el = host
    host = null
    if (!saved) return el.remove()
    // Brief thank-you, then go away.
    el.remove()
    const thanks = document.createElement('modcap-recording')
    const r = thanks.attachShadow({ mode: 'closed' })
    r.innerHTML = `<style>${CSS}</style><div class="bar"><span class="done">✓ Recording saved. Thank you!</span></div>`
    ;(document.body ?? document.documentElement).append(thanks)
    setTimeout(() => thanks.remove(), 4000)
  }

  const contains = (target: EventTarget | null) =>
    !!host && target instanceof Node && (target === host || host.contains(target))

  /** Keep the bar out of a screenshot: hidden, still in place, so nothing on the page moves. */
  function conceal(hidden: boolean) {
    if (hidden) host?.style.setProperty('visibility', 'hidden', 'important')
    else host?.style.removeProperty('visibility')
  }

  return { show, hide, contains, conceal, isShown: () => !!host }
}
