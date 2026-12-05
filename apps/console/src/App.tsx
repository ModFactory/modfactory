import { useQuery } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { Shell } from './components/Shell.tsx'
import { Spinner } from './components/ui.tsx'
import { ApiError, api, type Info, type User } from './lib/api.ts'
import { SessionContext } from './lib/session.ts'
import { Login, Setup } from './pages/Auth.tsx'
import { ConnectAi } from './pages/ConnectAi.tsx'
import { FlowPage } from './pages/Flow.tsx'
import { NotFound } from './pages/NotFound.tsx'
import { ProjectPage } from './pages/Project.tsx'
import { ProjectsPage } from './pages/Projects.tsx'

const router = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { index: true, element: <ProjectsPage /> },
      { path: 'projects/:projectId', element: <ProjectPage /> },
      { path: 'flows/:flowId', element: <FlowPage /> },
      { path: 'connect-ai', element: <ConnectAi /> },
      { path: '*', element: <NotFound /> },
    ],
  },
])

/** Boot gate: first-run setup → sign in → app. */
export function App() {
  const setup = useQuery({
    queryKey: ['setup'],
    queryFn: () => api.get<{ needsSetup: boolean; isLocal: boolean }>('/setup'),
  })
  const me = useQuery({
    queryKey: ['me'],
    enabled: setup.data?.needsSetup === false,
    retry: false,
    queryFn: async () => {
      try {
        return (await api.get<{ user: User }>('/auth/me')).user
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null
        throw err
      }
    },
  })
  const info = useQuery({
    queryKey: ['info'],
    queryFn: () => api.get<Info>('/info'),
    staleTime: Infinity,
  })

  if (setup.isPending) return <Spinner />
  if (setup.error) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-muted">
        Can't reach the ModFactory server. Is it running?
      </div>
    )
  }
  if (setup.data.needsSetup) return <Setup isLocal={setup.data.isLocal} />
  if (me.isPending) return <Spinner />
  if (!me.data) return <Login />

  return (
    <SessionContext.Provider value={{ user: me.data, info: info.data }}>
      <RouterProvider router={router} />
    </SessionContext.Provider>
  )
}
