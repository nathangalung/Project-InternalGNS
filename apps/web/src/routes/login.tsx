import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import * as auth from "@/features/auth/api"
import { useAuth } from "@/features/auth/hooks"
import Login from "@/features/auth/Login"
import { nextPath } from "@/lib/next-path"
import { restoreSession } from "@/lib/session"

export const Route = createFileRoute("/login")({
  validateSearch: (raw: Record<string, unknown>): { next?: string } => ({
    next: nextPath(raw.next),
  }),
  // A live refresh cookie skips the form.
  beforeLoad: async () => {
    // Form shows during an outage.
    if (await restoreSession().catch(() => false)) throw redirect({ to: "/" })
  },
  component: LoginRoute,
})

function LoginRoute() {
  const navigate = useNavigate()
  const { login } = useAuth()
  const { next = "/" } = Route.useSearch()

  return (
    <Login
      onLogin={async (email, password) => {
        const resp = await auth.login(email, password)
        login(resp.token)
        void navigate({ href: next })
      }}
    />
  )
}
