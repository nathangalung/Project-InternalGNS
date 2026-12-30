import { createFileRoute } from "@tanstack/react-router"
import { validateOrderSearch } from "@/features/purchases/list-search"
import OrderList from "@/features/purchases/OrderList"

export const Route = createFileRoute("/_authed/purchases/")({
  validateSearch: validateOrderSearch,
  component: OrderList,
})
