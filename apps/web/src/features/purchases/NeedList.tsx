import { Link } from "@tanstack/react-router"
import { useId, useMemo, useState } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import LoadError from "@/components/shared/LoadError"
import LoadingState from "@/components/shared/LoadingState"
import NavTrail from "@/components/shared/NavTrail"
import SearchInput from "@/components/shared/SearchInput"
import InternalNote from "@/features/quotations/InternalNote"
import TakeStockModal from "@/features/stock/TakeStockModal"
import { useTrailState } from "@/hooks/useNavTrail"
import { filterChips } from "@/lib/filter-chips"
import { formatNumber, formatRupiah, toNum } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { lookupFailure } from "@/lib/lookup"
import { listCrumb } from "@/lib/nav-trail"
import { ui } from "@/lib/ui"
import { useListScreen } from "@/lib/useListScreen"
import type { PurchaseNeedRow } from "@/types/api"
import BatchPurchaseModal from "./BatchPurchaseModal"
import { useNeeds, usePoCoverage, usePoProgress } from "./hooks"
import { NEED_FILTERS, needListSchema } from "./list-search"
import { groupNeeds, isReadyGroup, type NeedGroup, needParts, poLabel } from "./purchaseNeeds"

// The API's page limit.
const LIMIT = 200

const fallback = [listCrumb("/purchases")]

// Tambah Pembelian, grouped per vendor.
export default function NeedList() {
  // Ticked until the user unticks.
  const [skipped, setSkipped] = useState<number[]>([])
  const [taking, setTaking] = useState<PurchaseNeedRow | null>(null)
  const [batch, setBatch] = useState<NeedGroup[] | null>(null)
  const list = useListScreen(needListSchema, "/purchase-needs")
  const trail = useTrailState()
  const { debouncedSearch, filters } = list
  const params = useMemo(
    () => ({
      q: debouncedSearch || undefined,
      clientId: filters.clientId ?? undefined,
      poId: filters.poId ?? undefined,
      limit: LIMIT,
    }),
    [debouncedSearch, filters],
  )
  const query = useNeeds(params)
  const orders = usePoProgress({ state: "need", limit: LIMIT }).data?.rows ?? []
  const failure = lookupFailure(query)
  const rows = query.data?.rows ?? []
  const total = query.data?.total ?? 0
  const takingNow = rows.find((n) => n.poItemId === taking?.poItemId)
  const groups = groupNeeds(rows)
  const picked = (g: NeedGroup) => ({
    ...g,
    rows: g.rows.filter((n) => !skipped.includes(n.poItemId)),
  })
  const ready = groups.map(picked).filter(isReadyGroup)
  const known = orders.some((o) => o.poId === filters.poId)
  // A fully ordered PO lists no line.
  const chosen = usePoCoverage(filters.poId ?? undefined).data
  const poText = chosen ? poLabel(chosen.poNumber) : "PO terpilih"

  const chips = filterChips(
    { term: debouncedSearch, clear: list.clearSearch },
    filters,
    NEED_FILTERS,
    {
      clientId: () => `Klien: ${rows[0]?.clientName ?? "terpilih"}`,
      poId: () => poText,
    },
    list.patchFilters,
  )

  const toggle = (id: number) =>
    setSkipped((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  return (
    <>
      <div className={ui.pageContent}>
        <NavTrail current="Tambah Pembelian" fallback={fallback} />
        <div className={ui.pageHeader}>
          <div>
            <h1 className={ui.pageTitle}>Tambah Pembelian</h1>
            <p className="m-0 mt-1 text-sm text-dark-600">Setiap vendor dibuatkan 1 nota.</p>
          </div>
          <div className={`${ui.pageActions} flex-wrap sm:justify-end`}>
            <Link
              to="/purchases/add"
              state={trail}
              className={`${ui.btnOutline} whitespace-nowrap no-underline`}
            >
              Pembelian Tanpa PO
            </Link>
            {ready.length > 1 && (
              <button
                type="button"
                className={`${ui.btnPrimary} whitespace-nowrap`}
                onClick={() => setBatch(ready)}
              >
                Buat {ready.length} Nota Sekaligus
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-4 max-sm:flex-col max-sm:items-stretch">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder="Cari PO, klien, atau produk..."
          />
          <select
            aria-label="Pilih PO"
            className={`${ui.fieldInput} font-sans sm:w-[320px]`}
            value={filters.poId ?? ""}
            onChange={(e) =>
              list.applyFilters({ ...filters, poId: Number(e.target.value) || null })
            }
          >
            <option value="">Semua PO</option>
            {filters.poId && !known && <option value={filters.poId}>{poText}</option>}
            {orders.map((o) => (
              <option key={o.poId} value={o.poId}>
                {poLabel(o.poNumber)}, {o.clientName}
              </option>
            ))}
          </select>
        </div>

        <ActiveFilters
          chips={chips}
          onClearAll={() => {
            list.clearSearch()
            list.applyFilters(NEED_FILTERS)
          }}
        />

        {total > LIMIT && (
          <p role="note" className="m-0 rounded-md bg-accent-100 p-4 text-sm text-accent-800">
            Baru {LIMIT} dari {formatNumber(total)} barang yang tampil. Pilih PO atau cari untuk
            mempersempit.
          </p>
        )}
        {query.isLoading && <LoadingState label="Memuat kebutuhan PO..." />}
        {failure && <LoadError message="Gagal memuat kebutuhan PO." {...failure} />}
        {query.isSuccess && rows.length === 0 && (
          <p className={`${ui.panel} m-0 text-center text-sm text-dark-500`}>
            {filters.poId && !debouncedSearch
              ? "Semua barang PO ini sudah terpenuhi atau dipesan."
              : emptyListText(list, "Semua kebutuhan PO sudah terpenuhi atau dipesan.")}
          </p>
        )}
        {groups.map((g) => (
          <VendorGroup
            key={g.vendorId ?? 0}
            group={g}
            picked={picked(g).rows}
            onToggle={toggle}
            onTake={setTaking}
            onBuy={(ready) => setBatch([ready])}
            main={ready.length < 2}
          />
        ))}
      </div>

      {batch && (
        <BatchPurchaseModal
          groups={batch}
          onDone={() => setBatch(null)}
          onClose={() => setBatch(null)}
        />
      )}
      {taking && (
        <TakeStockModal
          need={{
            poItemId: taking.poItemId,
            itemName: taking.itemName,
            unitCode: taking.unitCode,
            // A refusal reloads both.
            openQty: takingNow?.needQty ?? "0",
            stockQty: takingNow?.stockQty ?? taking.stockQty,
          }}
          onClose={() => setTaking(null)}
        />
      )}
    </>
  )
}

// Each vendor gets 1 nota.
function VendorGroup({
  group,
  picked,
  onToggle,
  onTake,
  onBuy,
  main,
}: {
  group: NeedGroup
  picked: PurchaseNeedRow[]
  onToggle: (poItemId: number) => void
  onTake: (n: PurchaseNeedRow) => void
  onBuy: (ready: NeedGroup) => void
  // Buat Sekaligus leads otherwise.
  main: boolean
}) {
  const id = useId()
  const trail = useTrailState()
  const chosen = { ...group, rows: picked }
  const button = main ? ui.btnPrimary : ui.btnOutline
  const buyLabel = {
    "aria-label": `Buat nota ${group.vendorId ? group.vendorName : "tanpa vendor"}`,
    children: `Buat Nota (${picked.length} Barang)`,
  }
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className={`${ui.sectionTitle} [overflow-wrap:anywhere]`}>
          {group.vendorId ? (
            <EntityLink kind="vendor" id={group.vendorId} tone="name">
              {group.vendorName}
            </EntityLink>
          ) : (
            "Belum Ada Vendor"
          )}
        </h2>
        {isReadyGroup(chosen) ? (
          <button
            type="button"
            className={`${button} whitespace-nowrap`}
            onClick={() => onBuy(chosen)}
            {...buyLabel}
          />
        ) : (
          // Vendor or price still missing.
          picked.length > 0 && (
            <Link
              to="/purchases/add"
              search={{ needs: picked.map((n) => n.poItemId).join(",") }}
              state={trail}
              className={`${button} whitespace-nowrap no-underline`}
              {...buyLabel}
            />
          )
        )}
      </div>
      <div className={ui.tableWrap}>
        <table className="w-full min-w-[900px] table-fixed border-collapse">
          <thead>
            <tr className={ui.theadRow}>
              <th className={`${ui.thTight} w-[50px]`}>
                <span className="sr-only">Pilih</span>
              </th>
              <th className={`${ui.thTight} w-[240px]`}>PO</th>
              <th className={ui.thTight}>Nama Barang</th>
              <th className={`${ui.thTight} w-[140px]`}>Perlu Dibeli</th>
              <th className={`${ui.thTight} w-[130px]`}>Harga Satuan</th>
              <th className={`${ui.thTight} w-[150px]`}>Stok Tersedia</th>
            </tr>
          </thead>
          <tbody>
            {group.rows.map((n) => {
              const stock = toNum(n.stockQty)
              return (
                <tr key={n.poItemId} className={ui.tr}>
                  <td className={ui.tdTight}>
                    <input
                      type="checkbox"
                      className={`h-4 w-4 ${ui.focusRing}`}
                      checked={picked.includes(n)}
                      onChange={() => onToggle(n.poItemId)}
                      aria-label={`Pilih ${n.itemName} untuk ${poLabel(n.poNumber)}`}
                    />
                  </td>
                  <td className={ui.tdTight}>
                    <EntityLink
                      kind="poPurchasing"
                      id={n.poId}
                      className="[overflow-wrap:anywhere]"
                    >
                      {poLabel(n.poNumber)}
                    </EntityLink>
                    <span className="block text-[13px] text-dark-500">
                      No. {n.lineNumber}, {n.clientName}
                    </span>
                  </td>
                  <td className={ui.tdTight}>
                    {n.itemCode ? `${n.itemCode} - ${n.itemName}` : n.itemName}
                    <InternalNote note={n.internalNote} />
                  </td>
                  <td className={ui.tdTightNumber}>
                    <span className="font-semibold text-dark-900">
                      {formatNumber(n.needQty)} {n.unitCode}
                    </span>
                    <span className="block text-[13px] text-dark-500">{needParts(n)}</span>
                  </td>
                  <td className={ui.tdTightNumber}>
                    {toNum(n.unitCost) > 0 ? formatRupiah(n.unitCost) : "Belum ada harga"}
                  </td>
                  <td className={ui.tdTightNumber}>
                    {stock > 0 ? `${formatNumber(stock)} ${n.unitCode}` : "-"}
                    {stock > 0 && (
                      <button
                        type="button"
                        className={`mt-1 ml-auto block rounded-sm text-sm font-semibold text-primary-700 hover:underline ${ui.focusRing}`}
                        aria-label={`Ambil ${n.itemName} dari stok`}
                        onClick={() => onTake(n)}
                      >
                        Ambil dari Stok
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
