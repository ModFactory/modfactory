import { createContext, useContext } from 'react'
import type { Info, User } from './api.ts'

export interface Session {
  user: User
  info: Info | undefined
}

export const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const s = useContext(SessionContext)
  if (!s) throw new Error('useSession outside SessionContext')
  return s
}
