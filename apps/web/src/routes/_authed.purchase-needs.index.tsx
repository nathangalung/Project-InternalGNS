import { createFileRoute } from "@tanstack/react-router"
import { validateNeedSearch } from "@/features/purchases/list-search"
import NeedList from "@/features/purchases/NeedList"

export const Route = createFileRoute("/_authed/purchase-needs/")({
  validateSearch: validateNeedSearch,
  component: NeedList,
})
