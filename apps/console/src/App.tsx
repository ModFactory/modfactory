import { useQuery } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { type RouteHandle, Shell } from './components/Shell.tsx'
import { Spinner } from './components/ui.tsx'
import { ApiError, api, type Info, type User } from './lib/api.ts'
import { SessionContext } from './lib/session.ts'
import { Login } from './pages/Auth.tsx'
import { CapturePage } from './pages/Capture.tsx'
import { ConnectAi } from './pages/ConnectAi.tsx'
import { FlowPage } from './pages/Flow.tsx'
import { NotFound } from './pages/NotFound.tsx'
import {
  ProjectCapturesPage,
  ProjectFlowsPage,
  ProjectIndex,
  ProjectParticipantsPage,
} from './pages/Project.tsx'
import { Home, ProjectsPage } from './pages/Projects.tsx'
import { SettingsPage } from './pages/Settings.tsx'
import { AdminStep, WelcomePage } from './pages/Welcome.tsx'

const router = createBrowserRouter([
  // The setup wizard is full-screen, outside the app shell.
  { path: 'welcome', element: <WelcomePage /> },
  {
    element: <Shell />,
    children: [
      { index: true, element: <Home /> },
      { path: 'projects', element: <ProjectsPage /> },
      { path: 'projects/:projectId', element: <ProjectIndex /> },
      // The flows screens lay out their own columns (the flow list, then the page).
      {
        path: 'projects/:projectId/flows',
        element: <ProjectFlowsPage />,
        handle: { fullBleed: true } satisfies RouteHandle,
      },
      { path: 'projects/:projectId/captures', element: <ProjectCapturesPage /> },
      { path: 'projects/:projectId/participants', element: <ProjectParticipantsPage /> },
      {
        path: 'flows/:flowId',
        element: <FlowPage />,
        handle: { fullBleed: true } satisfies RouteHandle,
      },
      {
        path: 'captures/:captureId',
        element: <CapturePage />,
        handle: { fullBleed: true } satisfies RouteHandle,
      },
      { path: 'connect-ai', element: <ConnectAi /> },
      { path: 'settings', element: <SettingsPage section="general" /> },
      { path: 'settings/data', element: <SettingsPage section="data" /> },
      { path: '*', element: <NotFound /> },
    ],
  },
])

/** Boot gate: first-run admin setup → sign in → app (or the rest of the setup wizard). */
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
  if (setup.data.needsSetup) return <AdminStep isLocal={setup.data.isLocal} />
  if (me.isPending) return <Spinner />
  if (!me.data) return <Login />

  return (
    <SessionContext.Provider value={{ user: me.data, info: info.data }}>
      <RouterProvider router={router} />
    </SessionContext.Provider>
  )
}
