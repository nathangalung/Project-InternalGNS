import { createFileRoute } from "@tanstack/react-router"
import { validateProfitSearch } from "@/features/profit/list-search"
import ProfitReport from "@/features/profit/ProfitReport"

export const Route = createFileRoute("/_authed/profit-report/")({
  validateSearch: validateProfitSearch,
  component: ProfitReport,
})
