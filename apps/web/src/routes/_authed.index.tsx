import { createFileRoute, redirect } from "@tanstack/react-router"
import RouteNotFound from "@/components/shared/RouteNotFound"
import { queryKeys } from "@/lib/query-keys"
import { roleCanAccess } from "@/lib/rbac"
import type { MeUser } from "@/types/api"

// Each role opens its own dashboard.
export const Route = createFileRoute("/_authed/")({
  beforeLoad: ({ context }) => {
    const role = context.queryClient.getQueryData<MeUser>(queryKeys.auth.me())?.role
    for (const page of ["operations", "finance"] as const) {
      if (roleCanAccess(role, `dashboard-${page}`)) {
        throw redirect({ to: `/dashboard/${page}`, replace: true })
      }
    }
  },
  component: RouteNotFound,
})
