import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookOpen,
  Bot,
  Check,
  ChevronsUpDown,
  CircleHelp,
  FolderKanban,
  ListVideo,
  LogOut,
  type LucideIcon,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Puzzle,
  Settings,
  Sparkles,
  Sun,
  Users,
  Workflow,
} from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useMatches } from 'react-router'
import { api, type Project } from '../lib/api.ts'
import { setCurrentProject, useCurrentProjectId } from '../lib/currentProject.ts'
import { useLiveUpdates } from '../lib/live.ts'
import { useSession } from '../lib/session.ts'
import { type ThemeChoice, useTheme } from '../lib/theme.ts'
import { Logo } from './Logo.tsx'
import { Menu, MenuItem, MenuLabel, MenuSeparator, type MenuTriggerProps } from './Menu.tsx'
import { useSetupProgress } from './SetupCard.tsx'
import { cx } from './ui.tsx'

const THEME_CHOICES: { choice: ThemeChoice; label: string; icon: LucideIcon }[] = [
  { choice: 'system', label: 'Match system', icon: Monitor },
  { choice: 'light', label: 'Light', icon: Sun },
  { choice: 'dark', label: 'Dark', icon: Moon },
]

/** A route's `handle`. `fullBleed`: the page fills the main area instead of a centered column. */
export interface RouteHandle {
  fullBleed?: boolean
}

/** Not `modfactory.`-prefixed, so a server reset (Settings) keeps it. */
const COLLAPSED_KEY = 'modfactory-ui.sidebarCollapsed'

const DOCS_URL = 'https://github.com/ModFactory/modfactory#readme'

/** A project's sections. Flow and capture pages belong to the project the sidebar shows. */
const projectNav = (id: string) => [
  {
    to: `/projects/${id}/flows`,
    label: 'Flows',
    icon: Workflow,
    match: (p: string) => p.startsWith(`/projects/${id}/flows`) || p.startsWith('/flows/'),
  },
  {
    to: `/projects/${id}/captures`,
    label: 'Captures',
    icon: ListVideo,
    match: (p: string) => p.startsWith(`/projects/${id}/captures`) || p.startsWith('/captures/'),
  },
  {
    to: `/projects/${id}/participants`,
    label: 'Participants',
    icon: Users,
    match: (p: string) => p.startsWith(`/projects/${id}/participants`),
  },
]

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

const rowClass = (active: boolean, collapsed: boolean) =>
  cx(
    'flex w-full items-center gap-2.5 rounded-lg py-1.5 text-sm transition',
    collapsed ? 'justify-center px-0' : 'px-2.5',
    active ? 'bg-panel-2 text-fg' : 'text-muted hover:bg-panel-2 hover:text-fg',
  )

/** A sidebar link: icon and label, or the icon alone with the label on hover when collapsed. */
function NavRow({
  to,
  label,
  icon: Icon,
  active,
  collapsed,
  badge,
}: {
  to: string
  label: string
  icon: LucideIcon
  active: boolean
  collapsed: boolean
  /** A count that needs attention: a pill after the label, or a dot on the icon when collapsed. */
  badge?: { count: number; label: string }
}) {
  const full = badge ? `${label}: ${badge.label}` : label
  return (
    <Tip label={full} show={collapsed}>
      <NavLink
        to={to}
        aria-label={collapsed || badge ? full : undefined}
        aria-current={active ? 'page' : undefined}
        className={rowClass(active, collapsed)}
      >
        <span className="relative shrink-0">
          <Icon className="size-4" />
          {badge && collapsed && (
            <span className="absolute -top-1 -right-1 size-2 rounded-full bg-accent ring-2 ring-panel" />
          )}
        </span>
        {!collapsed && label}
        {badge && !collapsed && (
          <span className="ml-auto rounded-full bg-accent px-1.5 text-[11px] leading-4 font-semibold text-white tabular-nums">
            {badge.count}
          </span>
        )}
      </NavLink>
    </Tip>
  )
}

/** A sidebar button that opens a menu to its right. */
function MenuRow({
  label,
  icon: Icon,
  collapsed,
  trigger,
}: {
  label: string
  icon: LucideIcon
  collapsed: boolean
  trigger: MenuTriggerProps
}) {
  const { open, ...props } = trigger
  return (
    <Tip label={label} show={collapsed && !open}>
      <button
        type="button"
        {...props}
        aria-label={collapsed ? label : undefined}
        className={rowClass(open, collapsed)}
      >
        <Icon className="size-4 shrink-0" />
        {!collapsed && label}
      </button>
    </Tip>
  )
}

/** How far the side logo keeps from the nav and the footer, in px. */
const SIDE_LOGO_GAP = 12

/**
 * The wordmark turned on its side, bottom to top, centered on the collapsed sidebar's full height.
 * It sits in the free space between the nav and the footer (`space`), and hides when, centered on
 * the bar, it would not fit there: a short window, or a long nav.
 */
function SideLogo({ space }: { space: RefObject<HTMLDivElement | null> }) {
  const logo = useRef<HTMLDivElement>(null)
  const [fits, setFits] = useState(false)
  useEffect(() => {
    const free = space.current
    const bar = free?.parentElement
    if (!free || !bar) return
    const check = () => {
      const f = free.getBoundingClientRect()
      const b = bar.getBoundingClientRect()
      const half = (logo.current?.offsetHeight ?? 0) / 2 + SIDE_LOGO_GAP
      const middle = b.top + b.height / 2
      setFits(middle - half >= f.top && middle + half <= f.bottom)
    }
    check()
    const observer = new ResizeObserver(check)
    observer.observe(free)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [space])

  return (
    <div
      aria-hidden="true"
      className={cx(
        'pointer-events-none absolute inset-0 flex items-center justify-center text-fg/15',
        !fits && 'invisible',
      )}
    >
      <div ref={logo} className="relative h-40 w-5">
        <Logo className="absolute top-1/2 left-1/2 h-5 w-40 -translate-x-1/2 -translate-y-1/2 -rotate-90" />
      </div>
    </div>
  )
}

function ProjectBadge({ name }: { name: string }) {
  return (
    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-xs font-semibold text-accent">
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}

/** Which project the sidebar shows, and a way to switch, see them all, or make a new one. */
function ProjectSwitcher({
  projects,
  current,
  collapsed,
}: {
  projects: Project[]
  current: Project | null
  collapsed: boolean
}) {
  const label = current ? current.name : 'Choose a project'
  return (
    <Menu
      placement={collapsed ? 'right-start' : 'below'}
      trigger={({ open, ...props }) => (
        <Tip label={label} show={collapsed && !open}>
          <button
            type="button"
            {...props}
            aria-label={collapsed ? `Project: ${label}` : undefined}
            className={cx(
              'flex w-full items-center gap-2 rounded-lg text-left text-sm transition hover:bg-panel-2',
              collapsed ? 'justify-center py-1' : 'border border-line px-2 py-1.5',
              open && 'bg-panel-2',
            )}
          >
            {current ? (
              <ProjectBadge name={current.name} />
            ) : (
              <FolderKanban className="size-4 shrink-0 text-muted" />
            )}
            {!collapsed && (
              <>
                <span className={cx('min-w-0 flex-1 truncate', !current && 'text-muted')}>
                  {label}
                </span>
                <ChevronsUpDown className="size-3.5 shrink-0 text-muted" />
              </>
            )}
          </button>
        </Tip>
      )}
    >
      {(close) => (
        <>
          {projects.length > 0 && (
            <>
              <MenuLabel>Projects</MenuLabel>
              <div className="max-h-72 overflow-y-auto">
                {projects.map((p) => (
                  <MenuItem
                    key={p.id}
                    to={`/projects/${p.id}/flows`}
                    label={p.name}
                    active={p.id === current?.id}
                    trailing={p.id === current?.id && <Check className="size-3.5 text-accent" />}
                    onClick={() => {
                      setCurrentProject(p.id)
                      close()
                    }}
                  />
                ))}
              </div>
              <MenuSeparator />
            </>
          )}
          <MenuItem icon={FolderKanban} label="All projects" to="/projects" onClick={close} />
          <MenuItem icon={Plus} label="New project" to="/projects?new=1" onClick={close} />
        </>
      )}
    </Menu>
  )
}

export function Shell() {
  useLiveUpdates()
  const { pathname } = useLocation()
  const fullBleed = useMatches().some((m) => (m.handle as RouteHandle | undefined)?.fullBleed)
  const { user, info } = useSession()
  const { choice: themeChoice, setChoice: setTheme } = useTheme()
  const qc = useQueryClient()
  const logout = useMutation({
    mutationFn: () => api.post('/auth/logout'),
    onSuccess: () => qc.invalidateQueries(),
  })
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === '1')
  const menuWasOpen = useRef(false)
  const setup = useSetupProgress()
  const freeSpace = useRef<HTMLDivElement>(null)
  const setSidebar = (next: boolean) => {
    setCollapsed(next)
    localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0')
  }

  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: () => api.get<{ projects: Project[] }>('/projects').then((r) => r.projects),
  })
  // The project in the address wins; flow and capture pages set it when they load.
  const fromUrl = /^\/projects\/([^/]+)/.exec(pathname)?.[1]
  const stored = useCurrentProjectId()
  const currentId = fromUrl ?? stored
  const current = projects.data?.find((p) => p.id === currentId) ?? null
  useEffect(() => {
    if (fromUrl) setCurrentProject(fromUrl)
  }, [fromUrl])
  // Forget a project that was deleted (or a server that was reset).
  useEffect(() => {
    if (projects.data && stored && !projects.data.some((p) => p.id === stored))
      setCurrentProject(null)
  }, [projects.data, stored])

  const name = user.displayName ?? user.username
  const installUrl = info?.modcap.storeUrl ?? info?.modcap.downloadUrl ?? null
  const avatar = (
    <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
      {name.slice(0, 1).toUpperCase()}
    </div>
  )

  return (
    <div className="flex h-full">
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: a mouse shortcut; the expand button does it from the keyboard */}
      <aside
        className={cx(
          'relative flex shrink-0 flex-col border-r border-line bg-panel',
          collapsed ? 'w-14 cursor-e-resize' : 'w-60',
        )}
        onPointerDown={(e) => {
          // A click that closes an open menu only closes the menu.
          menuWasOpen.current = !!e.currentTarget.querySelector('[role=menu]')
        }}
        onClick={(e) => {
          // Collapsed: a click on the background (not a button, link or menu) expands it.
          if (!collapsed || menuWasOpen.current) return
          if ((e.target as Element).closest('a, button, input, select, [role=menu]')) return
          setSidebar(false)
        }}
      >
        {collapsed ? (
          <div className="flex justify-center pt-5 pb-3">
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
          <div className="flex items-center justify-between pt-5 pr-2 pb-3 pl-4">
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

        <div className="px-2 pb-3">
          <ProjectSwitcher projects={projects.data ?? []} current={current} collapsed={collapsed} />
        </div>

        <nav aria-label="Project" className="space-y-0.5 px-2">
          {current ? (
            projectNav(current.id).map((item) => (
              <NavRow
                key={item.to}
                to={item.to}
                label={item.label}
                icon={item.icon}
                active={item.match(pathname)}
                collapsed={collapsed}
              />
            ))
          ) : (
            <NavRow
              to="/projects"
              label="All projects"
              icon={FolderKanban}
              active={pathname === '/projects'}
              collapsed={collapsed}
            />
          )}
        </nav>

        {/* The free space between the nav and the footer. The side logo checks it fits here. */}
        <div ref={freeSpace} className="min-h-0 flex-1" />
        {collapsed && <SideLogo space={freeSpace} />}

        <div className="space-y-0.5 border-t border-line px-2 py-3">
          <Menu
            placement="right-end"
            trigger={(t) => (
              <MenuRow label="Help" icon={CircleHelp} collapsed={collapsed} trigger={t} />
            )}
          >
            {(close) => (
              <>
                <MenuItem icon={Sparkles} label="Setup guide" to="/welcome" onClick={close} />
                {installUrl && (
                  <MenuItem
                    icon={Puzzle}
                    label="Install ModCap"
                    href={installUrl}
                    onClick={close}
                  />
                )}
                <MenuItem icon={BookOpen} label="Documentation" href={DOCS_URL} onClick={close} />
                {info && (
                  <>
                    <MenuSeparator />
                    <MenuLabel>
                      <span className="block truncate font-mono" title={info.publicUrl}>
                        {info.publicUrl.replace(/^https?:\/\//, '')} · v{info.version}
                      </span>
                    </MenuLabel>
                  </>
                )}
              </>
            )}
          </Menu>

          {user.role === 'owner' && (
            <NavRow
              to="/settings"
              label="Settings"
              icon={Settings}
              active={pathname.startsWith('/settings')}
              collapsed={collapsed}
              badge={
                setup
                  ? {
                      count: setup.left,
                      label: `${setup.left} setup step${setup.left === 1 ? '' : 's'} left`,
                    }
                  : undefined
              }
            />
          )}

          <Menu
            placement="right-end"
            trigger={({ open, ...props }) => (
              <Tip label={name} show={collapsed && !open}>
                <button
                  type="button"
                  {...props}
                  aria-label={collapsed ? `Account: ${name}` : undefined}
                  className={cx(
                    'mt-1 flex w-full items-center gap-2.5 rounded-lg py-1.5 text-left transition hover:bg-panel-2',
                    collapsed ? 'justify-center px-0' : 'px-1.5',
                    open && 'bg-panel-2',
                  )}
                >
                  {avatar}
                  {!collapsed && (
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{name}</span>
                      <span className="block truncate text-xs text-muted">{user.role}</span>
                    </span>
                  )}
                </button>
              </Tip>
            )}
          >
            {(close) => (
              <>
                <MenuLabel>
                  Signed in as <span className="text-fg">{user.username}</span>
                </MenuLabel>
                <MenuItem icon={Bot} label="Connect your AI" to="/connect-ai" onClick={close} />
                <MenuSeparator />
                <MenuLabel>Appearance</MenuLabel>
                {THEME_CHOICES.map((t) => (
                  <MenuItem
                    key={t.choice}
                    icon={t.icon}
                    label={t.label}
                    active={t.choice === themeChoice}
                    trailing={
                      t.choice === themeChoice && <Check className="size-3.5 text-accent" />
                    }
                    onClick={() => setTheme(t.choice)}
                  />
                ))}
                <MenuSeparator />
                <MenuItem icon={LogOut} label="Sign out" onClick={() => logout.mutate()} />
              </>
            )}
          </Menu>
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
