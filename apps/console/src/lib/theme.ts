import { useSyncExternalStore } from 'react'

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

/** What the person picked. `system` (the default) follows the operating system's setting. */
export type ThemeChoice = 'system' | Theme

const choiceListeners = new Set<() => void>()

function readChoice(): ThemeChoice {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    return saved === 'light' || saved === 'dark' ? saved : 'system'
  } catch {
    return 'system'
  }
}

const systemTheme = (): Theme =>
  window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

/** Save a choice and show it. `system` forgets the saved theme, so the app follows the system. */
export function setThemeChoice(choice: ThemeChoice) {
  try {
    if (choice === 'system') localStorage.removeItem(THEME_KEY)
    else localStorage.setItem(THEME_KEY, choice)
  } catch {
    // Storage blocked: the choice lasts until the page reloads.
  }
  apply(choice === 'system' ? systemTheme() : choice)
  for (const listener of choiceListeners) listener()
}

function subscribeChoice(onChange: () => void) {
  choiceListeners.add(onChange)
  // Another tab changed it.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== THEME_KEY) return
    const choice = readChoice()
    apply(choice === 'system' ? systemTheme() : choice)
    onChange()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    choiceListeners.delete(onChange)
    window.removeEventListener('storage', onStorage)
  }
}

// A `system` choice follows the operating system as it switches, on every page (sign-in and the
// setup wizard too). index.html picked the theme before first paint.
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  if (readChoice() === 'system') apply(e.matches ? 'dark' : 'light')
})

/** The theme shown, the person's choice, and a way to change it. */
export function useTheme() {
  const theme = useAppTheme()
  const choice = useSyncExternalStore(subscribeChoice, readChoice)
  return { theme, choice, setChoice: setThemeChoice }
}
