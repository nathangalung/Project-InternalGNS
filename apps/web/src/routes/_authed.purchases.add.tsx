import { createFileRoute } from "@tanstack/react-router"
import { needIds, validatePurchaseAddSearch } from "@/features/purchases/list-search"
import PurchaseForm from "@/features/purchases/PurchaseForm"

export const Route = createFileRoute("/_authed/purchases/add")({
  validateSearch: validatePurchaseAddSearch,
  component: PurchaseAddRoute,
})

function PurchaseAddRoute() {
  const { po, needs } = Route.useSearch()
  return <PurchaseForm poId={po} needIds={needIds(needs)} />
}
