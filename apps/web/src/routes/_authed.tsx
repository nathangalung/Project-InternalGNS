import { useQueryErrorResetBoundary } from "@tanstack/react-query"
import { createFileRoute, Outlet, redirect, useNavigate, useRouter } from "@tanstack/react-router"
import { type ReactNode, useEffect, useState } from "react"
import RouteErrorFallback from "@/components/shared/RouteErrorFallback"
import Sidebar from "@/components/shared/Sidebar"
import * as authApi from "@/features/auth/api"
import { clearAuthState, useAuth } from "@/features/auth/hooks"
import SessionExpired from "@/features/auth/SessionExpired"
import { PageNameProvider, useHere } from "@/hooks/useNavTrail"
import { ApiError } from "@/lib/api-client"
import { MAIN_SCROLL_ID } from "@/lib/nav-trail"
import { nextPath } from "@/lib/next-path"
import { queryKeys } from "@/lib/query-keys"
import { roleCanOpen } from "@/lib/rbac"
import { restoreSession } from "@/lib/session"

export const Route = createFileRoute("/_authed")({
  // Restores from the refresh cookie.
  beforeLoad: async ({ context, location }) => {
    // A shared link opens after the login.
    const signIn = () => redirect({ to: "/login", search: { next: nextPath(location.href) } })
    if (!(await restoreSession())) throw signIn()
    let me: Awaited<ReturnType<typeof authApi.me>>
    try {
      me = await context.queryClient.fetchQuery({
        queryKey: queryKeys.auth.me(),
        queryFn: authApi.me,
        staleTime: 5 * 60 * 1000,
      })
    } catch (err) {
      // Only a 401 ends the session.
      if (!(err instanceof ApiError && err.status === 401)) throw err
      clearAuthState()
      throw signIn()
    }
    // Typed URLs respect the role matrix.
    if (!roleCanOpen(me.role, location.pathname)) {
      throw redirect({ to: "/" })
    }
  },
  component: AuthedLayout,
  // Errors render inside the shell.
  errorComponent: AuthedError,
})

// Open tabs tell their page.
function TabTitle() {
  const { label } = useHere()
  useEffect(() => {
    document.title = `${label} | GNS`
  }, [label])
  return null
}

// Sidebar plus scrolling main.
function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-dvh overflow-hidden bg-dark-50">
      <Sidebar />
      <main
        data-scroll-restoration-id={MAIN_SCROLL_ID}
        // Keeps hidden text inside its scroll
        className="relative ml-[232px] flex h-dvh min-w-0 flex-1 flex-col overflow-y-auto max-lg:ml-0 max-lg:scroll-pt-14 max-lg:pt-14"
      >
        <PageNameProvider>
          <TabTitle />
          {children}
        </PageNameProvider>
      </main>
      <SessionExpired />
    </div>
  )
}

// Coba Lagi refetches the page.
function AuthedError({ error }: { error: unknown }) {
  const router = useRouter()
  const queries = useQueryErrorResetBoundary()
  return (
    <AppShell>
      <RouteErrorFallback
        error={error}
        reset={() => {
          queries.reset()
          void router.invalidate()
        }}
      />
    </AppShell>
  )
}

// Signing out leaves, another user starts over.
function AuthedLayout() {
  const { owner } = useAuth()
  const [pageOwner, setPageOwner] = useState(owner)
  const navigate = useNavigate()
  useEffect(() => {
    if (owner === null) void navigate({ to: "/login" })
    else if (owner !== pageOwner) {
      void navigate({ to: "/" }).finally(() => setPageOwner(owner))
    }
  }, [owner, pageOwner, navigate])
  if (owner === null || owner !== pageOwner) return null
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  )
}
