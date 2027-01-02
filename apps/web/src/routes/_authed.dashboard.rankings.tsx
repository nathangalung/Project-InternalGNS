import { createFileRoute } from "@tanstack/react-router"
import { validateRankingSearch } from "@/features/dashboard/list-search"
import TopRankings from "@/features/dashboard/TopRankings"

export const Route = createFileRoute("/_authed/dashboard/rankings")({
  validateSearch: validateRankingSearch,
  component: TopRankings,
})
