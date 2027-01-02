import { createFileRoute } from "@tanstack/react-router"
import { validateDashboardSearch } from "@/features/dashboard/list-search"
import OperationsOverview from "@/features/dashboard/OperationsOverview"

export const Route = createFileRoute("/_authed/dashboard/operations")({
  validateSearch: validateDashboardSearch,
  component: OperationsOverview,
})
