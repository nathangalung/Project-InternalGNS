import { createFileRoute } from "@tanstack/react-router"
import NotFoundState from "@/components/shared/NotFoundState"
import { validateStockLedgerSearch } from "@/features/stock/list-search"
import StockLedger from "@/features/stock/StockLedger"
import { positiveInt } from "@/lib/list-search"

export const Route = createFileRoute("/_authed/stock/$itemId/$unitId")({
  validateSearch: validateStockLedgerSearch,
  component: StockLedgerRoute,
})

function StockLedgerRoute() {
  const params = Route.useParams()
  const itemId = positiveInt(params.itemId, Number.MAX_SAFE_INTEGER)
  const unitId = positiveInt(params.unitId, Number.MAX_SAFE_INTEGER)
  if (!itemId || !unitId) return <NotFoundState title="Stok Tidak Ditemukan" size="page" />
  return <StockLedger key={`${itemId}-${unitId}`} itemId={itemId} unitId={unitId} />
}
