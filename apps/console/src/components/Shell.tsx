import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Bot, FolderKanban, LogOut, Settings, Sparkles } from 'lucide-react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { api } from '../lib/api.ts'
import { useLiveUpdates } from '../lib/live.ts'
import { useSession } from '../lib/session.ts'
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

export function Shell() {
  useLiveUpdates()
  const { pathname } = useLocation()
  const { user, info } = useSession()
  const qc = useQueryClient()
  const logout = useMutation({
    mutationFn: () => api.post('/auth/logout'),
    onSuccess: () => qc.invalidateQueries(),
  })

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-panel">
        <div className="flex items-center gap-2.5 px-4 py-4">
          <Logo className="h-5 w-auto" />
          <span className="font-semibold tracking-tight">ModFactory</span>
        </div>
        <nav className="flex-1 space-y-0.5 px-2">
          {nav
            .filter((item) => !('ownerOnly' in item) || user.role === 'owner')
            .map(({ to, label, icon: Icon, match }) => (
              <NavLink
                key={to}
                to={to}
                className={cx(
                  'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition',
                  match(pathname)
                    ? 'bg-panel-2 text-fg'
                    : 'text-muted hover:bg-panel-2 hover:text-fg',
                )}
              >
                <Icon className="size-4" />
                {label}
              </NavLink>
            ))}
        </nav>
        <div className="border-t border-line p-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-7 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
              {(user.displayName ?? user.username).slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm">{user.displayName ?? user.username}</div>
              <div className="truncate text-xs text-muted">{user.role}</div>
            </div>
            <button
              title="Sign out"
              onClick={() => logout.mutate()}
              className="rounded-md p-1.5 text-muted hover:bg-panel-2 hover:text-fg"
            >
              <LogOut className="size-4" />
            </button>
          </div>
          {info && (
            <div
              className="mt-3 truncate font-mono text-[11px] text-muted/70"
              title={info.publicUrl}
            >
              {info.publicUrl.replace(/^https?:\/\//, '')} · v{info.version}
            </div>
          )}
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-8 py-8">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
