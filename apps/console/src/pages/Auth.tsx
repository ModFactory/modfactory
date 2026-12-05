import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { FormEvent, ReactNode } from 'react'
import { Logo } from '../components/Logo.tsx'
import { Button, ErrorText, Field, Input } from '../components/ui.tsx'
import { api } from '../lib/api.ts'

function AuthFrame({
  title,
  sub,
  children,
}: {
  title: string
  sub: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex min-h-full items-center justify-center bg-[radial-gradient(ellipse_at_top,rgba(124,92,255,0.15),transparent_60%)] p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2.5">
          <Logo />
          <span className="text-lg font-semibold tracking-tight">ModFactory</span>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <div className="mt-2 mb-6 text-sm text-muted">{sub}</div>
        {children}
      </div>
    </div>
  )
}

const values = (e: FormEvent<HTMLFormElement>) =>
  Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>

export function Login() {
  const qc = useQueryClient()
  const login = useMutation({
    mutationFn: (body: Record<string, string>) => api.post('/auth/login', body),
    onSuccess: () => qc.invalidateQueries(),
  })
  return (
    <AuthFrame title="Sign in" sub="Welcome back.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          login.mutate(values(e))
        }}
      >
        <Field label="Username">
          <Input name="username" required autoFocus autoComplete="username" />
        </Field>
        <Field label="Password">
          <Input name="password" type="password" required autoComplete="current-password" />
        </Field>
        <ErrorText error={login.error} />
        <Button type="submit" className="w-full py-2" loading={login.isPending}>
          Sign in
        </Button>
      </form>
    </AuthFrame>
  )
}
