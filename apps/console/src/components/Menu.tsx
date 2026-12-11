import type { LucideIcon } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { cx } from './ui.tsx'

/** Where the panel opens, relative to its button. */
type Placement = 'below' | 'right-start' | 'right-end'

const PLACEMENT: Record<Placement, string> = {
  below: 'top-full left-0 mt-1 w-full min-w-56',
  'right-start': 'top-0 left-full ml-2 w-60',
  'right-end': 'bottom-0 left-full ml-2 w-60',
}

export interface MenuTriggerProps {
  open: boolean
  'aria-expanded': boolean
  'aria-haspopup': 'menu'
  'aria-controls': string
  onClick: () => void
}

/**
 * A button that opens a small panel of links and actions. Closes on Escape, on a click outside,
 * and when an item is chosen.
 */
export function Menu({
  trigger,
  placement,
  children,
}: {
  trigger: (props: MenuTriggerProps) => ReactNode
  placement: Placement
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()

  const close = (refocus = false) => {
    setOpen(false)
    if (refocus) root.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus()
  }

  useEffect(() => {
    if (!open) return
    panel.current?.querySelector<HTMLElement>('a,button')?.focus()
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape closes the menu from any item inside
    <div
      ref={root}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          close(true)
        }
      }}
    >
      {trigger({
        open,
        'aria-expanded': open,
        'aria-haspopup': 'menu',
        'aria-controls': id,
        onClick: () => setOpen((o) => !o),
      })}
      {open && (
        <div
          ref={panel}
          id={id}
          role="menu"
          className={cx(
            'absolute z-50 rounded-lg border border-line bg-panel p-1 shadow-xl',
            PLACEMENT[placement],
          )}
        >
          {children(() => close())}
        </div>
      )}
    </div>
  )
}

const itemClass =
  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-muted outline-none hover:bg-panel-2 hover:text-fg focus-visible:bg-panel-2 focus-visible:text-fg'

export function MenuItem({
  icon: Icon,
  label,
  to,
  href,
  onClick,
  trailing,
  active,
}: {
  icon?: LucideIcon
  label: ReactNode
  /** An app route. */
  to?: string
  /** An external page, opened in a new tab. */
  href?: string
  onClick?: () => void
  trailing?: ReactNode
  active?: boolean
}) {
  const body = (
    <>
      {Icon && <Icon className="size-4 shrink-0" />}
      <span className={cx('min-w-0 flex-1 truncate', active && 'text-fg')}>{label}</span>
      {trailing}
    </>
  )
  if (to)
    return (
      <Link role="menuitem" to={to} onClick={onClick} className={itemClass}>
        {body}
      </Link>
    )
  if (href)
    return (
      <a
        role="menuitem"
        href={href}
        target="_blank"
        rel="noreferrer"
        onClick={onClick}
        className={itemClass}
      >
        {body}
      </a>
    )
  return (
    <button role="menuitem" type="button" onClick={onClick} className={itemClass}>
      {body}
    </button>
  )
}

export function MenuSeparator() {
  return <hr className="my-1 border-0 border-t border-line" />
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pt-1.5 pb-1 text-[11px] text-muted/80">{children}</div>
}
