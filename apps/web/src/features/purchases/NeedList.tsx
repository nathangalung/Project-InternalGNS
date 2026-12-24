import { useNavigate } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import Pagination from "@/components/shared/Pagination"
import SearchInput from "@/components/shared/SearchInput"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useMe } from "@/features/auth/hooks"
import TakeStockModal, { type TakeStockNeed } from "@/features/stock/TakeStockModal"
import { useTrailState } from "@/hooks/useNavTrail"
import { filterChips } from "@/lib/filter-chips"
import { formatNumber, formatRupiah } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { canWriteCatalog } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import { needParts, poLabel } from "./helpers"
import { useNeeds } from "./hooks"
import { NEED_FILTERS, needListSchema } from "./list-search"

// Perlu Dibeli, open PO lines.
export default function NeedList() {
  const canWrite = canWriteCatalog(useMe().data?.role)
  const navigate = useNavigate()
  const trail = useTrailState()
  const [picked, setPicked] = useState<number[]>([])
  const [taking, setTaking] = useState<TakeStockNeed | null>(null)
  const list = useListScreen(needListSchema, "/purchase-needs")
  const { debouncedSearch, filters, itemsPerPage, startIndex } = list
  const params = useMemo(
    () => ({
      q: debouncedSearch || undefined,
      clientId: filters.clientId ?? undefined,
      poId: filters.poId ?? undefined,
      limit: itemsPerPage,
      offset: startIndex,
    }),
    [debouncedSearch, filters, itemsPerPage, startIndex],
  )
  const { data, isLoading } = useNeeds(params)
  const rows = data?.rows ?? []
  const totalItems = data?.total ?? 0
  usePageWithin(list, data?.total)
  const first = rows[0]

  const chips = filterChips(
    { term: debouncedSearch, clear: list.clearSearch },
    filters,
    NEED_FILTERS,
    {
      clientId: () => `Klien: ${first?.clientName ?? "terpilih"}`,
      poId: () => (first ? poLabel(first.poNumber) : "PO terpilih"),
    },
    list.patchFilters,
  )

  const toggle = (id: number) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const cols = canWrite ? 8 : 6

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <div>
            <h1 className={ui.pageTitle}>Perlu Dibeli</h1>
            <p className="m-0 mt-1 text-sm text-dark-500">
              Baris PO yang belum terpenuhi oleh pembelian atau stok.
            </p>
          </div>
          {canWrite && (
            <div className={ui.pageActions}>
              <button
                type="button"
                className={`${ui.btnPrimary} min-w-[180px] whitespace-nowrap`}
                disabled={picked.length === 0}
                onClick={() =>
                  void navigate({
                    to: "/purchases/add",
                    search: { needs: picked.join(",") },
                    state: trail,
                  })
                }
              >
                Buat Pembelian{picked.length > 0 ? ` (${picked.length})` : ""}
              </button>
            </div>
          )}
        </div>

        <div className="flex">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder="Cari PO, klien, atau produk..."
          />
        </div>

        <ActiveFilters
          chips={chips}
          onClearAll={() => {
            list.clearSearch()
            list.applyFilters(NEED_FILTERS)
          }}
        />

        <div className={ui.tableWrap}>
          <table className="w-full min-w-[1000px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                {canWrite && (
                  <th className={`${ui.thCenter} w-[50px]`}>
                    <span className="sr-only">Pilih</span>
                  </th>
                )}
                <th className={`${ui.thCenter} w-[140px]`}>PO</th>
                <th className={`${ui.thCenter} w-[160px]`}>Klien</th>
                <th className={ui.thCenter}>Produk</th>
                <th className={`${ui.thCenter} w-[170px]`}>Perlu Dibeli</th>
                <th className={`${ui.thCenter} w-[110px]`}>Stok Tersedia</th>
                <th className={`${ui.thCenter} w-[160px]`}>Vendor Terakhir</th>
                {canWrite && <th className={`${ui.thCenter} w-[120px]`}>Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={cols} />}
              {!isLoading && rows.length === 0 && (
                <TableEmptyRow colSpan={cols}>
                  {emptyListText(list, "Semua kebutuhan PO sudah terpenuhi atau dipesan.")}
                </TableEmptyRow>
              )}
              {!isLoading &&
                rows.map((n) => {
                  const unit = n.unitCode
                  const stock = Number(n.stockQty)
                  return (
                    <tr key={n.poItemId} className={ui.tr}>
                      {canWrite && (
                        <td className={ui.tdCenter}>
                          <input
                            type="checkbox"
                            className={`h-4 w-4 ${ui.focusRing}`}
                            checked={picked.includes(n.poItemId)}
                            onChange={() => toggle(n.poItemId)}
                            aria-label={`Pilih ${n.itemName} untuk ${poLabel(n.poNumber)}`}
                          />
                        </td>
                      )}
                      <td className={ui.tdCenter}>
                        <EntityLink kind="purchaseOrder" quotationId={n.quotationId}>
                          {poLabel(n.poNumber)}
                        </EntityLink>
                        <span className="block text-[12px] text-dark-500">
                          Baris {n.lineNumber}
                        </span>
                      </td>
                      <td className={ui.tdCenter}>{n.clientName}</td>
                      <td className={ui.td}>
                        {n.itemCode ? `${n.itemCode} - ${n.itemName}` : n.itemName}
                      </td>
                      <td className={ui.tdCenter}>
                        <span className="font-bold text-[#191C1E]">
                          {formatNumber(n.needQty)} {unit}
                        </span>
                        <span className="block text-[12px] text-dark-500">{needParts(n)}</span>
                      </td>
                      <td className={ui.tdCenter}>
                        {stock > 0 ? `${formatNumber(stock)} ${unit}` : "-"}
                      </td>
                      <td className={ui.tdCenter}>
                        {n.vendorName ? (
                          <>
                            <EntityLink kind="vendor" id={n.vendorId} tone="name">
                              {n.vendorName}
                            </EntityLink>
                            {n.unitCost && (
                              <span className="block text-[12px] text-dark-500">
                                {formatRupiah(n.unitCost)}
                              </span>
                            )}
                          </>
                        ) : (
                          "-"
                        )}
                      </td>
                      {canWrite && (
                        <td className={ui.tdCenter}>
                          {stock > 0 && (
                            <button
                              type="button"
                              className={`rounded-sm text-sm font-semibold text-primary-700 hover:underline ${ui.focusRing}`}
                              aria-label={`Ambil ${n.itemName} dari stok`}
                              onClick={() =>
                                setTaking({
                                  poItemId: n.poItemId,
                                  itemName: n.itemName,
                                  unitCode: unit,
                                  openQty: n.needQty,
                                  stockQty: n.stockQty,
                                })
                              }
                            >
                              Ambil dari Stok
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  )
                })}
            </tbody>
          </table>
          <Pagination
            totalItems={totalItems}
            startIndex={startIndex}
            itemsPerPage={itemsPerPage}
            currentPage={list.currentPage}
            totalPages={list.totalPagesOf(totalItems)}
            resourceLabel="Baris"
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
          />
        </div>
      </div>

      {taking && <TakeStockModal need={taking} onClose={() => setTaking(null)} />}
    </>
  )
}
