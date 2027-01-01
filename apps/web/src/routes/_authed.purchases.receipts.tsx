import { createFileRoute } from "@tanstack/react-router"
import { validatePurchaseSearch } from "@/features/purchases/list-search"
import PurchaseList from "@/features/purchases/PurchaseList"

export const Route = createFileRoute("/_authed/purchases/receipts")({
  validateSearch: validatePurchaseSearch,
  component: PurchaseList,
})
