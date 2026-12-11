import type { LiveEvent } from '@modfactory/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

const EVENT_TYPES: LiveEvent['type'][] = [
  'participant.linked',
  'participant.changed',
  'flow.changed',
  'capture.created',
  'capture.updated',
  'capture.events',
  'request.changed',
  'finding.created',
  'ai.seen',
]

/**
 * Subscribe to the server's SSE stream and invalidate the queries each event touches.
 * EventSource reconnects on its own if the server restarts.
 */
export function useLiveUpdates() {
  const qc = useQueryClient()
  useEffect(() => {
    const es = new EventSource('/api/stream')
    const onEvent = (e: MessageEvent<string>) => {
      const event = JSON.parse(e.data) as LiveEvent
      qc.invalidateQueries({ queryKey: ['onboarding'] })
      if (event.type === 'ai.seen') {
        qc.invalidateQueries({ queryKey: ['tokens'] })
        return
      }
      qc.invalidateQueries({ queryKey: ['projects'] })
      qc.invalidateQueries({ queryKey: ['project', event.projectId] })
      qc.invalidateQueries({ queryKey: ['captures'] })
      if ('flowId' in event) qc.invalidateQueries({ queryKey: ['flow', event.flowId] })
      if ('captureId' in event) {
        qc.invalidateQueries({ queryKey: ['capture', event.captureId] })
        if (event.type === 'capture.events')
          qc.invalidateQueries({ queryKey: ['capture-events', event.captureId] })
      }
    }
    for (const t of EVENT_TYPES) es.addEventListener(t, onEvent)
    return () => es.close()
  }, [qc])
}
