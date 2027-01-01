import { createFileRoute } from "@tanstack/react-router"
import Dashboard from "@/features/dashboard/Dashboard"
import { validateDashboardSearch } from "@/features/dashboard/period"

export const Route = createFileRoute("/_authed/")({
  validateSearch: validateDashboardSearch,
  component: DashboardRoute,
})

function DashboardRoute() {
  return <Dashboard />
}
