import { createFileRoute } from "@tanstack/react-router"
import FinanceOverview from "@/features/dashboard/FinanceOverview"
import { validateDashboardSearch } from "@/features/dashboard/list-search"

export const Route = createFileRoute("/_authed/dashboard/finance")({
  validateSearch: validateDashboardSearch,
  component: FinanceOverview,
})
