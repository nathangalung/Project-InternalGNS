import { createFileRoute } from "@tanstack/react-router"
import { validatePoProgressSearch } from "@/features/purchases/list-search"
import PoProgressList from "@/features/purchases/PoProgressList"

export const Route = createFileRoute("/_authed/purchases/")({
  validateSearch: validatePoProgressSearch,
  component: PoProgressList,
})
