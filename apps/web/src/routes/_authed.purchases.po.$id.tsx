import { createFileRoute } from "@tanstack/react-router"
import NotFoundState from "@/components/shared/NotFoundState"
import PoPurchasing from "@/features/purchases/PoPurchasing"
import { positiveInt } from "@/lib/list-search"

export const Route = createFileRoute("/_authed/purchases/po/$id")({
  component: PoPurchasingRoute,
})

function PoPurchasingRoute() {
  const id = positiveInt(Route.useParams().id, Number.MAX_SAFE_INTEGER)
  if (!id) return <NotFoundState title="Pembelian PO Tidak Ditemukan" size="page" />
  return <PoPurchasing key={id} poId={id} />
}
