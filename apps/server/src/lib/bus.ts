import { EventEmitter } from 'node:events'
import type { LiveEvent } from '@modfactory/shared'

/** In-process pub/sub that feeds the console's live SSE stream. */
const emitter = new EventEmitter()
emitter.setMaxListeners(0)

export const bus = {
  publish(event: LiveEvent) {
    emitter.emit('live', event)
  },
  subscribe(fn: (event: LiveEvent) => void) {
    emitter.on('live', fn)
    return () => {
      emitter.off('live', fn)
    }
  },
}
