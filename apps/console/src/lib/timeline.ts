/** Scroll the flow timeline to the first of these events and flash all of them. */
export function jumpToEvents(seqs: number[]) {
  const rows = seqs
    .map((seq) => document.getElementById(`evt-${seq}`))
    .filter((el): el is HTMLElement => !!el)
  rows[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  for (const el of rows) {
    el.classList.remove('flash')
    void el.offsetWidth
    el.classList.add('flash')
  }
  return rows.length
}
