import { useEffect, useSyncExternalStore } from 'react'

/**
 * The project the sidebar is showing: the last one opened. `modfactory.`-prefixed, so a server
 * reset (Settings) forgets it along with the rest of the old server's state.
 */
const KEY = 'modfactory.currentProject'
const EVENT = 'modfactory:current-project'

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(EVENT, onChange)
    window.removeEventListener('storage', onChange)
  }
}

const read = () => localStorage.getItem(KEY)

export function useCurrentProjectId(): string | null {
  return useSyncExternalStore(subscribe, read)
}

export function setCurrentProject(id: string | null) {
  if (id === read()) return
  if (id) localStorage.setItem(KEY, id)
  else localStorage.removeItem(KEY)
  window.dispatchEvent(new Event(EVENT))
}

/** Pages that belong to a project call this, so the sidebar follows them there. */
export function useRememberProject(id: string | undefined) {
  useEffect(() => {
    if (id) setCurrentProject(id)
  }, [id])
}
