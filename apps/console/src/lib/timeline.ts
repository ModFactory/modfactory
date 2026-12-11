import { createContext, useContext } from 'react'

/**
 * Selection on the capture page. The event list on the left and the detail pane follow it, and
 * anything that refers to events (finding chips, diagram elements) selects through it.
 */
export interface CaptureNav {
  /** The selected event's seq, or null for the capture overview. */
  selected: number | null
  /** Select the first of these events and flash all of them in the list. */
  showEvents: (seqs: number[]) => void
}

export const CaptureNavContext = createContext<CaptureNav>({ selected: null, showEvents: () => {} })

export const useCaptureNav = () => useContext(CaptureNavContext)

/** Flash these rows of the event list, and bring the first into view. */
export function flashEvents(seqs: number[]) {
  const rows = seqs
    .map((seq) => document.getElementById(`evt-${seq}`))
    .filter((el): el is HTMLElement => !!el)
  rows[0]?.scrollIntoView({ block: 'nearest' })
  for (const el of rows) {
    el.classList.remove('flash')
    void el.offsetWidth
    el.classList.add('flash')
  }
}
