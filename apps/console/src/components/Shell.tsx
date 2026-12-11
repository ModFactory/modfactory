import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Bot,
  FolderKanban,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { NavLink, Outlet, useLocation, useMatches } from 'react-router'
import { api } from '../lib/api.ts'
import { useLiveUpdates } from '../lib/live.ts'
import { useSession } from '../lib/session.ts'
import { useTheme } from '../lib/theme.ts'
import { Logo } from './Logo.tsx'
import { cx } from './ui.tsx'

const nav = [
  {
    to: '/',
    label: 'Projects',
    icon: FolderKanban,
    match: (p: string) => !p.startsWith('/connect-ai') && !p.startsWith('/settings'),
  },
  {
    to: '/connect-ai',
    label: 'Connect your AI',
    icon: Bot,
    match: (p: string) => p.startsWith('/connect-ai'),
  },
  {
    to: '/welcome',
    label: 'Setup guide',
    icon: Sparkles,
    match: () => false,
  },
  {
    to: '/settings',
    label: 'Settings',
    icon: Settings,
    match: (p: string) => p.startsWith('/settings'),
    ownerOnly: true,
  },
]

/** A route's `handle`. `fullBleed`: the page fills the main area instead of a centered column. */
export interface RouteHandle {
  fullBleed?: boolean
}

/** Not `modfactory.`-prefixed, so a server reset (Settings) keeps it. */
const COLLAPSED_KEY = 'modfactory-ui.sidebarCollapsed'

/**
 * Shows `label` to the right of its child on hover or keyboard focus (unless `show` is false).
 * Visual only: give the child its own accessible name.
 */
function Tip({
  label,
  show = true,
  children,
}: {
  label: string
  show?: boolean
  children: ReactNode
}) {
  return (
    <div className="group/tip relative">
      {children}
      {show && (
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-full z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded-md border border-line bg-panel px-2 py-1 text-xs text-fg opacity-0 shadow-lg transition-opacity group-hover/tip:opacity-100 group-has-[:focus-visible]/tip:opacity-100"
        >
          {label}
        </span>
      )}
    </div>
  )
}

const iconButton = 'rounded-md p-1.5 text-muted hover:bg-panel-2 hover:text-fg'

export function Shell() {
  useLiveUpdates()
  const { pathname } = useLocation()
  const fullBleed = useMatches().some((m) => (m.handle as RouteHandle | undefined)?.fullBleed)
  const { user, info } = useSession()
  const { theme, toggle: toggleTheme } = useTheme()
  const qc = useQueryClient()
  const logout = useMutation({
    mutationFn: () => api.post('/auth/logout'),
    onSuccess: () => qc.invalidateQueries(),
  })
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === '1')
  const setSidebar = (next: boolean) => {
    setCollapsed(next)
    localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0')
  }

  const name = user.displayName ?? user.username
  const themeLabel = theme === 'dark' ? 'Light mode' : 'Dark mode'
  const ThemeIcon = theme === 'dark' ? Sun : Moon
  const themeButton = (
    <button type="button" aria-label={themeLabel} onClick={toggleTheme} className={iconButton}>
      <ThemeIcon className="size-4" />
    </button>
  )
  const signOutButton = (
    <button
      type="button"
      aria-label="Sign out"
      onClick={() => logout.mutate()}
      className={iconButton}
    >
      <LogOut className="size-4" />
    </button>
  )
  const avatar = (
    <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
      {name.slice(0, 1).toUpperCase()}
    </div>
  )

  return (
    <div className="flex h-full">
      <aside
        className={cx(
          'flex shrink-0 flex-col border-r border-line bg-panel',
          collapsed ? 'w-14' : 'w-60',
        )}
      >
        {collapsed ? (
          <div className="flex justify-center pt-5 pb-4">
            <Tip label="Expand sidebar">
              <button
                type="button"
                aria-label="Expand sidebar"
                onClick={() => setSidebar(false)}
                className={iconButton}
              >
                <PanelLeftOpen className="size-4" />
              </button>
            </Tip>
          </div>
        ) : (
          <div className="flex items-center justify-between pt-5 pr-2 pb-4 pl-4">
            <Logo className="h-5 w-auto" />
            <Tip label="Collapse sidebar">
              <button
                type="button"
                aria-label="Collapse sidebar"
                onClick={() => setSidebar(true)}
                className={iconButton}
              >
                <PanelLeftClose className="size-4" />
              </button>
            </Tip>
          </div>
        )}
        <nav className="flex-1 space-y-0.5 px-2">
          {nav
            .filter((item) => !('ownerOnly' in item) || user.role === 'owner')
            .map(({ to, label, icon: Icon, match }) => (
              <Tip key={to} label={label} show={collapsed}>
                <NavLink
                  to={to}
                  aria-label={collapsed ? label : undefined}
                  className={cx(
                    'flex items-center gap-2.5 rounded-lg py-1.5 text-sm transition',
                    collapsed ? 'justify-center px-0' : 'px-2.5',
                    match(pathname)
                      ? 'bg-panel-2 text-fg'
                      : 'text-muted hover:bg-panel-2 hover:text-fg',
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  {!collapsed && label}
                </NavLink>
              </Tip>
            ))}
        </nav>
        <div className={cx('border-t border-line', collapsed ? 'px-2 py-3' : 'p-3')}>
          {collapsed ? (
            <div className="flex flex-col items-center gap-1">
              <Tip label={`${name} · ${user.role}`}>{avatar}</Tip>
              <Tip label={themeLabel}>{themeButton}</Tip>
              <Tip label="Sign out">{signOutButton}</Tip>
            </div>
          ) : (
            <div className="flex items-center gap-2.5">
              {avatar}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{name}</div>
                <div className="truncate text-xs text-muted">{user.role}</div>
              </div>
              <Tip label={themeLabel}>{themeButton}</Tip>
              <Tip label="Sign out">{signOutButton}</Tip>
            </div>
          )}
          {!collapsed && info && (
            <div
              className="mt-3 truncate font-mono text-[11px] text-muted/70"
              title={info.publicUrl}
            >
              {info.publicUrl.replace(/^https?:\/\//, '')} · v{info.version}
            </div>
          )}
        </div>
      </aside>
      {fullBleed ? (
        // The page lays itself out across the whole area, with its own scrolling columns.
        <main className="min-w-0 flex-1 overflow-hidden">
          <Outlet />
        </main>
      ) : (
        <main className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-6xl px-8 py-8">
            <Outlet />
          </div>
        </main>
      )}
    </div>
  )
}
