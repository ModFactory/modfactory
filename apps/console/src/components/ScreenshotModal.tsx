import { X } from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'

/**
 * A screenshot over the whole window. Closes with Esc, the close button, or a click anywhere
 * but the image. A native <dialog>: it sits above everything and keeps keyboard focus inside.
 */
export function ScreenshotModal({
  src,
  alt,
  caption,
  onClose,
}: {
  src: string
  alt: string
  caption?: ReactNode
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  // No close() on unmount: removing the dialog takes it off the screen, and close() would fire
  // onClose (in development React runs this effect twice, which would shut it at once).
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal()
  }, [])

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Esc closes it (native dialog), the click is a shortcut
    <dialog
      ref={ref}
      aria-label={alt}
      onClose={onClose}
      onClick={(e) => {
        if (!(e.target instanceof HTMLImageElement)) ref.current?.close()
      }}
      className="m-0 h-dvh max-h-none w-dvw max-w-none bg-transparent p-0 backdrop:bg-black/85"
    >
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6">
        <img
          src={src}
          alt={alt}
          className="max-h-[calc(100dvh-5rem)] max-w-full rounded-md object-contain shadow-2xl"
        />
        {caption && <div className="text-xs text-white/70">{caption}</div>}
      </div>
      <button
        type="button"
        aria-label="Close"
        title="Close (Esc)"
        className="absolute top-4 right-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
      >
        <X className="size-5" />
      </button>
    </dialog>
  )
}
