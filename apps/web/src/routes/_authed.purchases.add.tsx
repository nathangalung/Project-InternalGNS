import { createFileRoute } from "@tanstack/react-router"
import { needIds, validatePurchaseAddSearch } from "@/features/purchases/list-search"
import PurchaseForm from "@/features/purchases/PurchaseForm"

export const Route = createFileRoute("/_authed/purchases/add")({
  validateSearch: validatePurchaseAddSearch,
  component: PurchaseAddRoute,
})

function PurchaseAddRoute() {
  // The router keeps refused values.
  const { needs, again } = validatePurchaseAddSearch(Route.useSearch())
  // Keyed, so another start reloads.
  return <PurchaseForm key={`${again}-${needs}`} againId={again} needIds={needIds(needs)} />
}
