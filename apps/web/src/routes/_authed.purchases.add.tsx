import { createFileRoute } from "@tanstack/react-router"
import { needIds, validatePurchaseAddSearch } from "@/features/purchases/list-search"
import PurchaseForm from "@/features/purchases/PurchaseForm"

export const Route = createFileRoute("/_authed/purchases/add")({
  validateSearch: validatePurchaseAddSearch,
  component: PurchaseAddRoute,
})

function PurchaseAddRoute() {
  // The router keeps refused values.
  const { po, needs } = validatePurchaseAddSearch(Route.useSearch())
  return <PurchaseForm poId={po} needIds={needIds(needs)} />
}
