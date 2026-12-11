import { useCallback, useEffect, useSyncExternalStore } from 'react'

export type Theme = 'light' | 'dark'

/**
 * The saved choice. index.html reads the same key before first paint; without one, the theme
 * follows the system. Not `modfactory.`-prefixed, so a server reset (Settings) keeps it.
 */
const THEME_KEY = 'modfactory-ui.theme'

const root = document.documentElement

function apply(theme: Theme) {
  root.classList.toggle('dark', theme === 'dark')
}

const getTheme = (): Theme => (root.classList.contains('dark') ? 'dark' : 'light')

/** The `dark` class on <html> is the source of truth: every component sees the same theme. */
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(root, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}

/** The app's current theme. */
export function useAppTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme)
}

/** The app's theme plus a toggle that saves the choice. Mount it once (the shell). */
export function useTheme() {
  const theme = useAppTheme()

  // No saved choice: keep following the system.
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      if (!localStorage.getItem(THEME_KEY)) apply(mq.matches ? 'dark' : 'light')
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const toggle = useCallback(() => {
    const next = getTheme() === 'dark' ? 'light' : 'dark'
    apply(next)
    localStorage.setItem(THEME_KEY, next)
  }, [])

  return { theme, toggle }
}
