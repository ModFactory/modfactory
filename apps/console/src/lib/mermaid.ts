/**
 * Renders the Mermaid diagrams a developer's AI saved. Mermaid is large, so it loads on
 * first use. Renders run one at a time: the theme is global Mermaid config.
 */
export type DiagramTheme = 'light' | 'dark'

/** Backgrounds for the preview and for downloaded images, so text is readable on its own. */
export const DIAGRAM_BG: Record<DiagramTheme, string> = { light: '#ffffff', dark: '#16161d' }

let queue: Promise<unknown> = Promise.resolve()
let n = 0

export function renderMermaid(source: string, theme: DiagramTheme): Promise<string> {
  const job = queue.then(async () => {
    const { default: mermaid } = await import('mermaid')
    mermaid.initialize({
      startOnLoad: false,
      // Labels are written by an AI: sanitize them, no scripts or click handlers.
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: theme === 'dark' ? 'dark' : 'default',
      fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
      // Plain SVG text instead of HTML labels, so downloads render the same as the preview.
      htmlLabels: false,
      flowchart: { htmlLabels: false },
    })
    const { svg } = await mermaid.render(`mf-diagram-${++n}`, source)
    return svg
  })
  queue = job.catch(() => {})
  return job
}

export function currentTheme(): DiagramTheme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

/** A standalone SVG with the theme's background painted in. */
export function standaloneSvg(svg: string, theme: DiagramTheme) {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = doc.documentElement
  const [x = 0, y = 0, w = 800, h = 600] = (root.getAttribute('viewBox') ?? '')
    .split(/[\s,]+/)
    .map(Number)
  root.setAttribute('width', String(w))
  root.setAttribute('height', String(h))
  root.removeAttribute('style')
  const bg = doc.createElementNS('http://www.w3.org/2000/svg', 'rect')
  for (const [k, v] of Object.entries({ x, y, width: w, height: h, fill: DIAGRAM_BG[theme] }))
    bg.setAttribute(k, String(v))
  root.insertBefore(bg, root.firstChild)
  return { svg: new XMLSerializer().serializeToString(root), width: w, height: h }
}

export async function svgToPng(svg: string, width: number, height: number, scale = 2) {
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width * scale)
  canvas.height = Math.ceil(height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is not available')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png'),
  )
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
