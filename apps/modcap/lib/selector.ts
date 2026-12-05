/** Build a reasonably stable CSS selector for an element, for the capture timeline. */
/** Visible text, as the user sees it (innerText respects CSS; textContent doesn't). */
// biome-ignore lint/performance/useDomNodeTextContent: we want rendered text, not source text
const seenText = (el: Element | null) => (el as HTMLElement | null)?.innerText

const looksGenerated = (s: string) => /\d{3,}|[a-f0-9]{8,}|^(ember|react|ng-|mui-|css-)/i.test(s)

const esc = (s: string) =>
  typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&')

export function cssSelector(el: Element): string {
  const parts: string[] = []
  let node: Element | null = el
  while (node && node.nodeType === 1 && parts.length < 5) {
    const tag = node.tagName.toLowerCase()
    if (node.id && !looksGenerated(node.id)) {
      parts.unshift(`#${esc(node.id)}`)
      break
    }
    for (const attr of ['data-testid', 'data-test', 'data-cy', 'name', 'aria-label']) {
      const v = node.getAttribute(attr)
      if (v && v.length < 60) {
        parts.unshift(`${tag}[${attr}="${esc(v)}"]`)
        node = null
        break
      }
    }
    if (!node) break
    const parent: Element | null = node.parentElement
    if (parent) {
      const same = [...parent.children].filter((c) => c.tagName === node?.tagName)
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag)
    } else {
      parts.unshift(tag)
    }
    node = parent
  }
  return parts.join(' > ')
}

const INTERACTIVE =
  'a, button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="option"], [role="treeitem"], [onclick], li, td, th'

/** The element a click was really "on": the nearest interactive ancestor, if any. */
export const clickTarget = (el: Element) => el.closest(INTERACTIVE) ?? el

export function visibleText(el: Element): string | undefined {
  const h = el as HTMLElement
  const text =
    (h instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(h.type)
      ? h.value
      : '') ||
    h.getAttribute('aria-label') ||
    seenText(h) ||
    h.getAttribute('title') ||
    h.getAttribute('placeholder') ||
    ''
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean ? clean.slice(0, 120) : undefined
}

export function fieldLabel(el: HTMLElement): string | undefined {
  const id = el.id
  const byFor = id ? document.querySelector(`label[for="${esc(id)}"]`) : null
  const text =
    el.getAttribute('aria-label') ||
    seenText(byFor) ||
    seenText(el.closest('label')) ||
    el.getAttribute('placeholder') ||
    el.getAttribute('name') ||
    undefined
  return text?.replace(/\s+/g, ' ').trim().slice(0, 120) || undefined
}

const SENSITIVE_NAME = /pass|pwd|secret|ssn|social|cvv|cvc|card.?num|pin\b|token/i

/** Fields whose values must never leave the browser. */
export function isSensitive(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement && el.type === 'password') return true
  const ac = el.getAttribute('autocomplete') ?? ''
  if (/cc-|one-time-code|current-password|new-password/.test(ac)) return true
  return SENSITIVE_NAME.test(`${el.getAttribute('name') ?? ''} ${el.id}`)
}
