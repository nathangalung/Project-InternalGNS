import { createFileRoute } from "@tanstack/react-router"
import { validateStockSearch } from "@/features/stock/list-search"
import StockList from "@/features/stock/StockList"

export const Route = createFileRoute("/_authed/stock/")({
  validateSearch: validateStockSearch,
  component: StockList,
})
