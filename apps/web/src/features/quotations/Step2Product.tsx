import type React from "react"
import { useRef, useState } from "react"
import Pagination from "@/components/shared/Pagination"
import StatusBadge from "@/components/shared/StatusBadge"
import { matchRows, recommend } from "@/features/items/api"
import type { UnitIndex } from "@/features/units/match"
import { TONE } from "@/lib/badge-tone"
import { errorMessage } from "@/lib/errors"
import { formatNumber, formatPercent, type StepValue } from "@/lib/format"
import { clampPage, pageCount } from "@/lib/pagination"
import { entityLink, ui } from "@/lib/ui"
import AuthorMarks from "./AuthorMarks"
import { parseRfq } from "./api"
import ClientRequestsCard from "./ClientRequestsCard"
import { type DiscountLine, discountButtonLabel } from "./discount"
import Fact from "./Fact"
import InternalNote from "./InternalNote"
import { importedLines, importReview, importSummary, withDoubts } from "./import"
import LineProblemList from "./LineProblemList"
import { type LineProblem, lineGaps, qtyIssue, requestDiffers, requestedCode } from "./lines"
import MoveLineModal from "./MoveLineModal"
import CostBreakdown from "./QuotationDetail/CostBreakdown"
import RequestOffer from "./RequestOffer"
import { countUnknownUnits, type ProductItem, unitIssue } from "./wizard"
import { wizardClasses } from "./wizard-styles"

const iconBtn = `inline-flex rounded-sm p-1 disabled:cursor-not-allowed disabled:opacity-40 ${ui.focusRing}`
const lineAction = `rounded-md border border-dark-300 px-2.5 py-1 text-[13px] font-medium text-dark-700 transition hover:bg-dark-50 aria-pressed:border-dark-700 disabled:cursor-not-allowed disabled:opacity-40 ${ui.focusRing}`
// Amber, the send rule refuses it.
const gapAction = `text-left text-[13px] font-medium text-accent-800 underline-offset-2 hover:underline disabled:cursor-default disabled:no-underline ${ui.focusRing}`
const checkToggle =
  "flex cursor-pointer items-center gap-1.5 rounded-md border border-dark-300 px-2.5 py-1 text-[13px] font-medium text-dark-700 has-checked:border-emerald-600 has-checked:text-emerald-700 has-disabled:cursor-not-allowed has-disabled:opacity-40"

type Step2ProductProps = {
  products: ProductItem[]
  deleteProduct: (id: number) => void
  setEditingProduct: (p: ProductItem | null) => void
  setShowProductAdd: (show: boolean) => void
  prodPageSize: number
  setProdPageSize: (size: number) => void
  prodPage: number
  setProdPage: (page: number | ((p: number) => number)) => void
  setShowDiscountModal: (show: boolean) => void
  discountPct: number
  // Stacked steps, else null
  discountSteps?: StepValue[] | null
  formatRp: (n: number) => string
  summaryTotalCost: number
  // Every line, shipping included, before the discount
  summaryTotal: number
  // A row per discount step
  discounts: DiscountLine[]
  summarySubTotal: number
  summaryDpp: number
  summaryPpn: number
  summaryGrandTotal: number
  // Product net minus harga beli
  summaryProfit: number
  // Taxed at 12%, or sold without PPN
  withPPN?: boolean
  // False bills shipping without PPN
  shippingPpn?: boolean
  shippingCost?: string
  // Absent when not this page's choice.
  setWithPPN?: (on: boolean) => void
  onImportProducts: (products: ProductItem[]) => void
  quotationId?: number
  // Server qty errors by card id
  qtyErrors?: Record<number, string>
  // Known unit ids by code
  unitByText: UnitIndex
  // Client whose history prices imports
  clientId?: number
  // Marks a line Tidak Ditawarkan
  toggleNoOffer?: (id: number) => void
  // Marks a line Sudah Dicek
  toggleChecked?: (id: number) => void
  // Opens a new line above it
  insertProduct?: (before: number) => void
  // Other lines shift
  moveProduct?: (id: number, position: number) => void
  // Import creates unknown products.
  autoCreate?: boolean
  // Opens a line, claiming it first.
  editProduct?: (p: ProductItem) => void
  // Editor names of lines other users hold
  lockedBy?: Record<number, string>
  // A PO line may stay at 0.
  allowQty0?: boolean
  // False for non-pricing roles.
  pricing?: boolean
  // No add, import or delete.
  lineSetLocked?: boolean
}

// Opens the line editor
function FixButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold disabled:cursor-default ${entityLink()}`}
    >
      Ubah Produk
    </button>
  )
}

export default function Step2Product({
  products,
  deleteProduct,
  setEditingProduct,
  setShowProductAdd,
  prodPageSize,
  setProdPageSize,
  prodPage,
  setProdPage,
  setShowDiscountModal,
  discountPct,
  discountSteps = null,
  formatRp,
  summaryTotalCost,
  summaryTotal,
  discounts,
  summarySubTotal,
  summaryDpp,
  summaryPpn,
  summaryGrandTotal,
  summaryProfit,
  withPPN = true,
  shippingPpn = true,
  shippingCost = "",
  setWithPPN,
  onImportProducts,
  quotationId,
  qtyErrors = {},
  unitByText,
  clientId,
  toggleNoOffer,
  toggleChecked,
  insertProduct,
  moveProduct,
  autoCreate = false,
  editProduct,
  lockedBy = {},
  allowQty0 = false,
  pricing = true,
  lineSetLocked = false,
}: Step2ProductProps) {
  // No unit warnings before the list loads
  const unitsReady = unitByText.size > 0
  const importFileRef = useRef<HTMLInputElement>(null)
  const [importMsg, setImportMsg] = useState<{
    text: string
    ok: boolean
    review?: LineProblem[]
  } | null>(null)

  const [importing, setImporting] = useState(false)
  const [moving, setMoving] = useState<{ line: ProductItem; position: number } | null>(null)
  const listTop = useRef<HTMLDivElement>(null)

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ""

    // The API refuses files without products.
    setImporting(true)
    try {
      const rows = await parseRfq(file)
      // Quotations leave unknowns open.
      const resp = await matchRows(rows, { clientId, autoCreate })
      // Failed pricing still imports, just unfilled.
      const itemIds = [...new Set(resp.rows.flatMap((r) => (r.matched ? [r.matched.itemId] : [])))]
      const recs = itemIds.length ? await recommend(itemIds, clientId).catch(() => []) : []
      // Never a line added meanwhile.
      const baseId = products.reduce((m, p) => Math.max(m, p.id), Date.now())
      const checked = withDoubts(resp.rows, recs, unitByText)
      const built = importedLines(checked, recs, baseId, unitByText)
      onImportProducts(built)
      const unknownUnits = unitsReady ? countUnknownUnits(built, unitByText) : 0
      // Stays up, naming lines needing work.
      setImportMsg({
        text: importSummary(built, checked, unknownUnits, pricing, autoCreate),
        ok: true,
        review: importReview(built, checked, products.length),
      })
    } catch (err) {
      const detail = errorMessage(err, "")
      const text = detail ? `Gagal membaca berkas: ${detail}` : "Gagal membaca berkas. Coba lagi."
      setImportMsg({ text, ok: false })
    } finally {
      setImporting(false)
    }
  }

  // The edit page claims first.
  function openEditor(p: ProductItem) {
    if (editProduct) return editProduct(p)
    setEditingProduct(p)
    setShowProductAdd(true)
  }

  const totalProds = products.length
  const totalPages = pageCount(totalProds, prodPageSize)
  // Removed lines can shrink pages.
  const page = clampPage(prodPage, totalPages)
  const start = (page - 1) * prodPageSize

  return (
    <div className={wizardClasses.stepContent}>
      {quotationId !== undefined && <ClientRequestsCard quotationId={quotationId} />}
      {/* Header */}
      <div className={wizardClasses.sectionHeader}>
        <h2 className={ui.sectionTitle}>Pilih Produk dan Harga</h2>
        <div className={wizardClasses.sectionActions}>
          <input
            ref={importFileRef}
            type="file"
            accept=".csv,.xlsx"
            className="hidden"
            onChange={handleImportFile}
          />
          {!lineSetLocked && (
            <button
              type="button"
              className={`${ui.btnOutline} disabled:cursor-wait`}
              onClick={() => importFileRef.current?.click()}
              disabled={importing}
            >
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              {importing ? "Memproses..." : "Unggah Excel/CSV"}
            </button>
          )}
          {pricing && (
            <button
              type="button"
              className={ui.btnOutline}
              onClick={() => setShowDiscountModal(true)}
            >
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
              {discountButtonLabel(discountPct, discountSteps)}
            </button>
          )}
          {!lineSetLocked && (
            <button
              type="button"
              className={ui.btnOutline}
              onClick={() => {
                setEditingProduct(null)
                setShowProductAdd(true)
              }}
            >
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
              Tambah Produk
            </button>
          )}
        </div>
      </div>

      {importMsg && (
        <div
          role={importMsg.ok ? "status" : "alert"}
          className={`rounded-md border px-4 py-2.5 text-[13px] font-medium ${
            importMsg.ok
              ? "border-emerald-500/20 bg-emerald-500/8 text-emerald-700"
              : "border-error/20 bg-error/8 text-error"
          }`}
        >
          {importMsg.text}
          {importMsg.review && importMsg.review.length > 0 && (
            <div className="mt-2 text-accent-800">
              Ada {importMsg.review.length} produk yang perlu dicek sebelum dikirim.
              <LineProblemList
                lines={importMsg.review}
                action="Periksa"
                onOpen={(line) => {
                  const p = products.find((x) => x.id === line.id)
                  if (p) openEditor(p)
                }}
              />
            </div>
          )}
        </div>
      )}

      <div ref={listTop} className="overflow-hidden rounded-lg border border-dark-200 bg-white">
        {totalProds === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-dark-600">
            Belum ada produk. Klik "Tambah Produk" untuk mulai.
          </p>
        ) : (
          <>
            <ul className="list-none divide-y divide-dark-200">
              {products.slice(start, start + prodPageSize).map((p, i) => {
                const globalIndex = start + i + 1
                const cost = p.costPrice ?? 0
                const profit = p.sellingPrice - cost
                const profitPct = formatPercent(cost > 0 ? (profit / cost) * 100 : 0)
                const requestName = p.requestedName || p.name
                const requestImpa = requestedCode(p)
                const isDifferent = requestDiffers(p)
                const qtyError = qtyErrors[p.id] ?? qtyIssue(p.qty, allowQty0)
                const unitError = unitsReady ? unitIssue(p.unit, unitByText) : null
                // Only quotations have a send rule.
                const gaps = toggleNoOffer ? lineGaps(p, pricing) : []
                const editor = lockedBy[p.id]
                return (
                  <li key={p.id} className="flex flex-col gap-3 px-5 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="text-sm font-semibold text-dark-900">
                          Produk {globalIndex}
                        </span>
                        {p.noOffer && <StatusBadge {...TONE.gray}>Tidak Ditawarkan</StatusBadge>}
                        {toggleChecked && p.checked === false && (
                          <StatusBadge {...TONE.amber}>Belum dicek</StatusBadge>
                        )}
                        {p.inStock && <StatusBadge {...TONE.green}>Ada stok</StatusBadge>}
                        {editor && (
                          <StatusBadge {...TONE.blue}>Sedang diubah oleh {editor}</StatusBadge>
                        )}
                        {!p.noOffer && gaps.length > 0 && (
                          // Opens the line to fill gaps.
                          <button
                            type="button"
                            onClick={() => openEditor(p)}
                            disabled={Boolean(editor)}
                            className={gapAction}
                          >
                            Belum lengkap: {gaps.join(", ")}. Lengkapi
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {insertProduct && (
                          <button
                            type="button"
                            onClick={() => insertProduct(p.id)}
                            aria-label={`Sisipkan produk di atas produk ${globalIndex}`}
                            title="Sisipkan produk baru di atas baris ini"
                            className={lineAction}
                          >
                            Sisipkan
                          </button>
                        )}
                        {moveProduct && totalProds > 1 && (
                          <button
                            type="button"
                            onClick={() => setMoving({ line: p, position: globalIndex })}
                            aria-label={`Pindah produk ${globalIndex} ke nomor lain`}
                            className={lineAction}
                          >
                            Pindah ke Nomor
                          </button>
                        )}
                        {toggleChecked && (
                          <label className={checkToggle}>
                            <input
                              type="checkbox"
                              checked={p.checked !== false}
                              onChange={() => toggleChecked(p.id)}
                              disabled={Boolean(editor)}
                              aria-label={`Sudah Dicek produk ${globalIndex}`}
                              className={`m-0 accent-emerald-600 ${ui.focusRing}`}
                            />
                            Sudah Dicek
                          </label>
                        )}
                        {toggleNoOffer && (
                          <button
                            type="button"
                            onClick={() => toggleNoOffer(p.id)}
                            disabled={Boolean(editor)}
                            aria-pressed={Boolean(p.noOffer)}
                            aria-label={`${p.noOffer ? "Tawarkan" : "Tidak Ditawarkan"} produk ${globalIndex}`}
                            className={lineAction}
                          >
                            {p.noOffer ? "Tawarkan" : "Tidak Ditawarkan"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditor(p)}
                          disabled={Boolean(editor)}
                          className={`${iconBtn} text-primary-700`}
                          title="Ubah Produk"
                          aria-label={`Ubah produk ${globalIndex}`}
                        >
                          <svg
                            aria-hidden="true"
                            width="18"
                            height="18"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M12 20h9" />
                            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                          </svg>
                        </button>
                        {!lineSetLocked && (
                          <button
                            type="button"
                            onClick={() => deleteProduct(p.id)}
                            disabled={Boolean(editor)}
                            className={`${iconBtn} text-error`}
                            title="Hapus Produk"
                            aria-label={`Hapus produk ${globalIndex}`}
                          >
                            <svg
                              aria-hidden="true"
                              width="18"
                              height="18"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
                            </svg>
                          </button>
                        )}
                      </div>
                    </div>
                    <RequestOffer
                      request={{ impaCode: requestImpa, name: requestName }}
                      offer={{ impaCode: p.impaCode, name: p.name }}
                      differs={isDifferent}
                    />
                    <InternalNote note={p.internalNote} />
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 xl:grid-cols-[2fr_1fr_1fr_1.5fr_1.5fr_1.8fr]">
                      <Fact label="Vendor">{p.vendor || "-"}</Fact>
                      <Fact
                        label="Jumlah"
                        more={
                          qtyError && (
                            <dd role="alert" className="text-[13px] text-error">
                              {qtyError}{" "}
                              <FixButton onClick={() => openEditor(p)} disabled={Boolean(editor)} />
                            </dd>
                          )
                        }
                      >
                        {formatNumber(p.qty)}
                      </Fact>
                      <Fact
                        label="Satuan"
                        more={
                          unitError && (
                            <dd role="alert" className="text-[13px] text-error">
                              {unitError}{" "}
                              <FixButton onClick={() => openEditor(p)} disabled={Boolean(editor)} />
                            </dd>
                          )
                        }
                      >
                        {p.unit || "-"}
                      </Fact>
                      {!p.noOffer && (
                        <Fact label="Harga Beli Satuan">
                          {p.costPrice === null ? "-" : formatRp(p.costPrice)}
                        </Fact>
                      )}
                      {!p.noOffer && pricing && (
                        <>
                          <Fact label="Harga Jual Satuan">{formatRp(p.sellingPrice)}</Fact>
                          <Fact label="Profit per Satuan">
                            {formatRp(profit)} ({profitPct})
                          </Fact>
                        </>
                      )}
                    </dl>
                    {p.noOffer && (
                      <p className="text-[13px] text-dark-600">
                        Tidak ditawarkan ke klien. Baris ini tidak masuk ke PO.
                      </p>
                    )}
                    <AuthorMarks createdBy={p.createdBy} editedBy={p.editedBy} />
                  </li>
                )
              })}
            </ul>
            <Pagination
              totalItems={totalProds}
              startIndex={start}
              itemsPerPage={prodPageSize}
              currentPage={page}
              totalPages={totalPages}
              resourceLabel="produk"
              onItemsPerPage={(n) => {
                setProdPageSize(n)
                setProdPage(1)
              }}
              onPage={(n) => {
                setProdPage(n)
                // The new page starts above.
                listTop.current?.scrollIntoView({ block: "start" })
              }}
            />
          </>
        )}
      </div>

      {moving && (
        <MoveLineModal
          name={moving.line.name || moving.line.requestedName}
          position={moving.position}
          total={totalProds}
          onMove={(position) => {
            moveProduct?.(moving.line.id, position)
            setProdPage(Math.ceil(position / prodPageSize))
          }}
          onClose={() => setMoving(null)}
        />
      )}

      <CostBreakdown
        showPrices={pricing}
        total={summaryTotal}
        discounts={discounts}
        subTotal={summarySubTotal}
        otherTaxBase={summaryDpp}
        ppn12={summaryPpn}
        withPPN={withPPN}
        onPpnChange={setWithPPN}
        shippingPpn={shippingPpn}
        shipping={Number(shippingCost)}
        totalCost={summaryTotalCost}
        totalProfit={summaryProfit}
        grandTotal={summaryGrandTotal}
      />
    </div>
  )
}
