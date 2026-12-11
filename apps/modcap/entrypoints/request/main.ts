/** Opened by the background when a new capture request arrives. */
import '@/lib/ui.css'
import { type PublicState, sendToBackground } from '@/lib/messages'
import { renderRequests } from '@/lib/requests'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

const showError = (message: string | null) => {
  $('error').hidden = !message
  $('error').textContent = message ?? ''
}

async function refresh() {
  const state = await sendToBackground<PublicState>({ type: 'getState' })
  // Started from here, or from the popup: nothing left to ask.
  if (state.capture || !state.linked) return window.close()
  $('empty').hidden = state.requests.length > 0
  renderRequests($('list'), state.requests, { onStarted: () => window.close(), onError: showError })
}

$('later').addEventListener('click', () => window.close())
void refresh()
setInterval(() => void refresh(), 2000)
