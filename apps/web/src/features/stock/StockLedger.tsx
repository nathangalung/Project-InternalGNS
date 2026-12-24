import EntityLink from "@/components/shared/EntityLink"
import LoadingState from "@/components/shared/LoadingState"
import NavTrail from "@/components/shared/NavTrail"
import NotFoundState from "@/components/shared/NotFoundState"
import Pagination from "@/components/shared/Pagination"
import RouteErrorFallback from "@/components/shared/RouteErrorFallback"
import StatCard from "@/components/shared/StatCard"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { poLabel } from "@/features/purchases/helpers"
import { isMissing } from "@/lib/errors"
import { formatDate, formatNumber, formatRupiah } from "@/lib/format"
import { listCrumb } from "@/lib/nav-trail"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import type { StockBalance, StockMovement } from "@/types/api"
import { signedQty } from "./helpers"
import { useStockBalance, useStockMovements } from "./hooks"
import { stockLedgerSchema } from "./list-search"

export type StockLedgerProps = { itemId: number; unitId: number }

const fallback = [listCrumb("/stock")]

// Riwayat Stok of one balance.
export default function StockLedger({ itemId, unitId }: StockLedgerProps) {
  const { data, isLoading, error, refetch } = useStockBalance(itemId, unitId)
  if (!data) {
    if (isLoading) return <LoadingState label="Memuat stok…" />
    if (error && !isMissing(error)) {
      return <RouteErrorFallback error={error} reset={() => void refetch()} />
    }
    return <NotFoundState title="Stok Tidak Ditemukan" size="page" />
  }
  return <Ledger balance={data} />
}

function Ledger({ balance: b }: { balance: StockBalance }) {
  const list = useListScreen(stockLedgerSchema, "/stock/$itemId/$unitId")
  const { itemsPerPage, startIndex } = list
  const { data, isLoading } = useStockMovements(b.itemId, b.unitId, {
    limit: itemsPerPage,
    offset: startIndex,
  })
  const rows = data?.rows ?? []
  const totalItems = data?.total ?? 0
  usePageWithin(list, data?.total)
  const name = b.itemCode ? `${b.itemCode} - ${b.itemName}` : b.itemName

  return (
    <div className={ui.pageContent}>
      <NavTrail current={`Stok ${b.itemName} (${b.unitCode})`} fallback={fallback} />
      <div className={ui.detailHeader}>
        <div className={ui.detailHeaderLeft}>
          <div className="min-w-0">
            <h1 className={ui.detailTitle}>Riwayat Stok</h1>
            <div className={ui.metaRow}>
              <span className={ui.metaText}>
                Produk:{" "}
                <EntityLink kind="product" id={b.itemId} tone="name">
                  {name}
                </EntityLink>
              </span>
              <span className={ui.metaText}>Satuan: {b.unitCode}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-4">
        <StatCard label="Jumlah" value={`${formatNumber(b.qty)} ${b.unitCode}`} tone="green" />
        <StatCard label="Harga Rata-Rata" value={b.avgCost ? formatRupiah(b.avgCost) : "-"} />
        <StatCard label="Nilai Stok" value={formatRupiah(b.value)} tone="violet" />
      </div>

      <div className={ui.tableWrap}>
        <table className="w-full min-w-[900px] border-collapse">
          <thead>
            <tr className={ui.theadRow}>
              <th className={`${ui.thCenter} w-[120px]`}>Tanggal</th>
              <th className={`${ui.thCenter} w-[170px]`}>Jenis</th>
              <th className={`${ui.thCenter} w-[100px]`}>Jumlah</th>
              <th className={`${ui.thCenter} w-[140px]`}>Nilai</th>
              <th className={`${ui.thCenter} w-[170px]`}>Saldo</th>
              <th className={`${ui.thCenter} w-[260px]`}>Keterangan</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <TableLoadingRow colSpan={6} />}
            {!isLoading && rows.length === 0 && (
              <TableEmptyRow colSpan={6}>Belum ada pergerakan stok.</TableEmptyRow>
            )}
            {!isLoading &&
              rows.map((m) => (
                <tr key={m.id} className={ui.tr}>
                  <td className={ui.tdCenter}>{formatDate(m.movementDate)}</td>
                  <td className={ui.tdCenter}>{m.kindLabel}</td>
                  <td className={`${ui.tdCenter} font-bold text-[#191C1E]`}>{signedQty(m.qty)}</td>
                  <td className={ui.tdCenter}>{formatRupiah(m.amount.replace("-", ""))}</td>
                  <td className={ui.tdCenter}>
                    {formatNumber(m.balanceQty)} {b.unitCode}
                    <span className="block text-[12px] text-dark-500">
                      {formatRupiah(m.balanceValue)}
                    </span>
                  </td>
                  <td className={ui.td}>
                    <MovementNote m={m} />
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
        <Pagination
          totalItems={totalItems}
          startIndex={startIndex}
          itemsPerPage={itemsPerPage}
          currentPage={list.currentPage}
          totalPages={list.totalPagesOf(totalItems)}
          resourceLabel="Pergerakan"
          onItemsPerPage={list.setItemsPerPage}
          onPage={list.setCurrentPage}
        />
      </div>
    </div>
  )
}

// Source links, reason and author.
function MovementNote({ m }: { m: StockMovement }) {
  return (
    <span className="flex flex-col gap-1">
      {m.purchaseNo && (
        <span>
          Pembelian{" "}
          <EntityLink kind="purchase" id={m.purchaseId}>
            {m.purchaseNo}
          </EntityLink>
        </span>
      )}
      {m.poId && (
        <span>
          <EntityLink kind="purchaseOrder" quotationId={m.quotationId}>
            {poLabel(m.poNumber)}
          </EntityLink>
        </span>
      )}
      {m.reason && <span>{m.reason}</span>}
      <span className="text-[12px] text-dark-500">Oleh {m.createdByName}</span>
    </span>
  )
}
