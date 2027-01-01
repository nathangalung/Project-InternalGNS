import type React from "react"
import { useRef, useState } from "react"
import PageButtons from "@/components/shared/PageButtons"
import RowsPerPageMenu from "@/components/shared/RowsPerPageMenu"
import { matchRows, recommend } from "@/features/items/api"
import type { UnitIndex } from "@/features/units/match"
import { errorMessage } from "@/lib/errors"
import { formatNumber, formatPercent, type StepValue } from "@/lib/format"
import { clampPage, pageCount } from "@/lib/pagination"
import { entityLink, totalFigure, ui } from "@/lib/ui"
import AuthorMarks from "./AuthorMarks"
import { parseRfq } from "./api"
import { type DiscountLine, discountButtonLabel } from "./discount"
import InternalNote from "./InternalNote"
import { importedLines, importReview, importSummary, withDoubts } from "./import"
import LineProblemList from "./LineProblemList"
import { type LineProblem, lineGaps, qtyIssue, requestDiffers, requestedCode } from "./lines"
import MoveLineModal from "./MoveLineModal"
import PpnSwitch from "./PpnSwitch"
import QuotationReviewCard from "./QuotationReviewCard"
import RequestOffer from "./RequestOffer"
import { countUnknownUnits, type ProductItem, unitIssue } from "./wizard"
import { qe, qep } from "./wizard-styles"

const costRow = "flex justify-between text-xs text-[#4B5563]"
const costValue = "font-semibold text-[#111827]"
const cardIconBtn = `rounded-sm p-0.5 disabled:cursor-not-allowed disabled:opacity-40 ${ui.focusRing}`

// Line state badges and toggle
const noOfferBadge =
  "mt-1 inline-block w-fit rounded-[4px] bg-[#F3F4F6] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.4px] text-[#374151]"
const gapBadge =
  "mt-1 inline-block w-fit rounded-[4px] bg-[rgba(245,158,11,0.15)] px-1.5 py-0.5 text-[11px] font-semibold text-[#92400E]"
const noOfferToggle = `rounded-md border border-dark-200 px-2 py-1 text-xs font-medium text-dark-700 transition hover:bg-dark-100 aria-pressed:border-dark-700 disabled:cursor-not-allowed disabled:opacity-40 ${ui.focusRing}`
const stockBadge =
  "mt-1 inline-block w-fit rounded-[4px] bg-[#DCFCE7] px-1.5 py-0.5 text-[11px] font-semibold text-[#166534]"
const editorBadge =
  "mt-1 inline-block w-fit rounded-[4px] bg-primary-50 px-1.5 py-0.5 text-[11px] font-semibold text-primary-700"
const checkToggle = `flex cursor-pointer items-center gap-1.5 rounded-md border border-dark-200 px-2 py-1 text-xs font-medium text-dark-700 has-checked:border-[#059669] has-checked:text-[#059669] has-disabled:cursor-not-allowed has-disabled:opacity-40`

type Step2ProductProps = {
  products: ProductItem[]
  deleteProduct: (id: number) => void
  setEditingProduct: (p: ProductItem | null) => void
  setShowProductAdd: (show: boolean) => void
  prodPageSize: number
  setProdPageSize: (size: number) => void
  prodPage: number
  setProdPage: (page: number | ((p: number) => number)) => void
  isRowDropdownOpen: boolean
  setIsRowDropdownOpen: (open: boolean) => void
  setShowDiscountModal: (show: boolean) => void
  discountPct: number
  // Stacked steps, else null
  discountSteps?: StepValue[] | null
  formatRp: (n: number) => string
  summaryTotalHargaBeli: number
  // Every line, shipping included, before the discount
  summaryTotal: number
  // One row per discount step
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
  allowZeroQty?: boolean
  // False for non-pricing roles.
  pricing?: boolean
  // No add, import or delete.
  fixedLines?: boolean
}

// Opens the line editor
function FixButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold disabled:cursor-default ${entityLink()}`}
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
  isRowDropdownOpen,
  setIsRowDropdownOpen,
  setShowDiscountModal,
  discountPct,
  discountSteps = null,
  formatRp,
  summaryTotalHargaBeli,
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
  allowZeroQty = false,
  pricing = true,
  fixedLines = false,
}: Step2ProductProps) {
  // No unit warnings before the list loads
  const unitsReady = unitByText.size > 0
  const importFileRef = useRef<HTMLInputElement>(null)
  const [importMsg, setImportMsg] = useState<{
    text: string
    ok: boolean
    review?: LineProblem[]
  } | null>(null)
  const [prodExpanded, setProdExpanded] = useState(true)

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
      const baseId = products.reduce((m, p) => Math.max(m, p.id), 0)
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
    <div className={qe.stepContent}>
      {quotationId !== undefined && <QuotationReviewCard quotationId={quotationId} />}
      {/* Header */}
      <div className={qe.sectionHeader}>
        <div>
          <h2 className={qe.sectionTitle}>Pilih Produk &amp; Harga</h2>
          <p className={qe.sectionDesc}>Tentukan produk dan harga penawaran.</p>
        </div>
        <div className={qe.sectionActions}>
          <input
            ref={importFileRef}
            type="file"
            accept=".csv,.xlsx"
            className="hidden"
            onChange={handleImportFile}
          />
          {!fixedLines && (
            <button
              type="button"
              className={`${qe.addBtn} w-[210px] justify-center disabled:cursor-wait disabled:opacity-60`}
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
              {importing ? "Memproses…" : "Unggah Excel/CSV"}
            </button>
          )}
          {pricing && (
            <button
              type="button"
              className={`${qe.addBtn} w-[210px] justify-center`}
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
          {!fixedLines && (
            <button
              type="button"
              className={`${qe.addBtn} w-[210px] justify-center`}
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
              ? "border-[rgba(16,185,129,0.2)] bg-[rgba(16,185,129,0.08)] text-[#059669]"
              : "border-[rgba(239,68,68,0.2)] bg-[rgba(239,68,68,0.08)] text-[#DC2626]"
          }`}
        >
          {importMsg.text}
          {importMsg.review && importMsg.review.length > 0 && (
            <div className="mt-2 text-[#B45309]">
              {importMsg.review.length} produk perlu dicek sebelum dikirim.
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

      {/* Product section */}
      <div>
        {/* Toolbar */}
        <div
          ref={listTop}
          className={`flex flex-wrap items-center justify-between gap-3 border border-[rgba(204,195,216,0.2)] bg-white px-5 py-3 ${
            prodExpanded ? "rounded-t-lg border-b-[rgba(204,195,216,0.15)]" : "rounded-lg"
          }`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <RowsPerPageMenu
              value={prodPageSize}
              options={[5, 10, 15]}
              onChange={(n) => {
                setProdPageSize(n)
                setProdPage(1)
              }}
              open={isRowDropdownOpen}
              onOpenChange={setIsRowDropdownOpen}
              triggerClassName={`flex items-center gap-2 rounded-sm border border-dark-200 bg-white px-2.5 py-[5px] text-[13px] text-[#4A4455] ${ui.focusRing}`}
              panelClassName="w-[140px] shadow-[0px_4px_16px_rgba(0,0,0,0.08)]"
              rowClassName="px-4"
            />
            <span className="text-xs font-medium text-[#6B7280]">
              Menampilkan {totalProds === 0 ? 0 : start + 1}-
              {Math.min(start + prodPageSize, totalProds)} dari {totalProds} produk
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <PageButtons
              currentPage={page}
              totalPages={totalPages}
              onPage={setProdPage}
              dimDisabled
            />
            <button
              type="button"
              onClick={() => setProdExpanded((e) => !e)}
              aria-expanded={prodExpanded}
              className={`flex items-center gap-[5px] rounded-sm border border-[rgba(204,195,216,0.5)] px-2.5 py-[5px] text-xs font-medium text-[#6B7280] ${ui.focusRing}`}
            >
              {prodExpanded ? "Sembunyikan" : "Tampilkan"}
              <svg
                aria-hidden="true"
                width="10"
                height="6"
                viewBox="0 0 10 6"
                fill="none"
                className={`motion-safe:transition-transform motion-safe:duration-200 ${prodExpanded ? "" : "rotate-180"}`}
              >
                <path
                  d="M1 5L5 1L9 5"
                  stroke="#6B7280"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        </div>

        {/* Cards */}
        {prodExpanded && (
          <div className="flex flex-col gap-4 rounded-b-lg border border-t-0 border-[rgba(204,195,216,0.2)] bg-white p-5">
            {products.length === 0 ? (
              <div className="py-12 text-center text-sm text-dark-500">
                Belum ada produk. Klik "Tambah Produk" untuk mulai.
              </div>
            ) : (
              products.slice(start, start + prodPageSize).map((p, i) => {
                const globalIndex = start + i + 1
                const cost = p.hargaBeli ?? 0
                const profit = p.hargaJual - cost
                const profitPct = formatPercent(cost > 0 ? (profit / cost) * 100 : 0)
                const requestNama = p.requestedNama || p.nama
                const requestKode = requestedCode(p)
                const isDifferent = requestDiffers(p)
                const qtyError = qtyErrors[p.id] ?? qtyIssue(p.jumlah, allowZeroQty)
                const unitError = unitsReady ? unitIssue(p.satuan, unitByText) : null
                // Only quotations have a send rule.
                const gaps = toggleNoOffer ? lineGaps(p, pricing) : []
                const editor = lockedBy[p.id]
                return (
                  <div key={p.id} className={`${qep.card} mb-0`}>
                    <div className={qep.cardHeader}>
                      <div className={qep.cardMeta}>
                        <span className={qep.cardLabel}>PRODUK {globalIndex}</span>
                        {p.noOffer ? (
                          <span className={noOfferBadge}>Tidak Ditawarkan</span>
                        ) : (
                          gaps.length > 0 && (
                            // Opens the line to fill gaps.
                            <button
                              type="button"
                              onClick={() => openEditor(p)}
                              disabled={Boolean(editor)}
                              className={`${gapBadge} cursor-pointer text-left underline-offset-2 hover:underline disabled:cursor-default disabled:no-underline ${ui.focusRing}`}
                            >
                              Belum lengkap: {gaps.join(", ")}. Lengkapi
                            </button>
                          )
                        )}
                        {toggleChecked && p.checked === false && (
                          <span className={gapBadge}>Belum dicek</span>
                        )}
                        {p.inStock && <span className={stockBadge}>Ada stok</span>}
                        {editor && <span className={editorBadge}>Sedang diedit oleh {editor}</span>}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-3">
                        {insertProduct && (
                          <button
                            type="button"
                            onClick={() => insertProduct(p.id)}
                            aria-label={`Sisipkan produk di atas produk ${globalIndex}`}
                            title="Sisipkan produk baru di atas baris ini"
                            className={noOfferToggle}
                          >
                            Sisipkan
                          </button>
                        )}
                        {moveProduct && totalProds > 1 && (
                          <button
                            type="button"
                            onClick={() => setMoving({ line: p, position: globalIndex })}
                            aria-label={`Pindah produk ${globalIndex} ke nomor lain`}
                            className={noOfferToggle}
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
                              className={`m-0 accent-[#059669] ${ui.focusRing}`}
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
                            className={noOfferToggle}
                          >
                            {p.noOffer ? "Tawarkan" : "Tidak Ditawarkan"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditor(p)}
                          disabled={Boolean(editor)}
                          className={`${cardIconBtn} text-primary-700`}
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
                        {!fixedLines && (
                          <button
                            type="button"
                            onClick={() => deleteProduct(p.id)}
                            disabled={Boolean(editor)}
                            className={`${cardIconBtn} text-error`}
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
                      request={{ kode: requestKode, nama: requestNama }}
                      offer={{ kode: p.kodeImpa, nama: p.nama }}
                      differs={isDifferent}
                    />
                    <InternalNote note={p.internalNote} />
                    <div className={qep.cardBody}>
                      <div className={qep.col}>
                        <div className={qep.field}>
                          <span className={qep.fieldLabel}>VENDOR</span>
                          <div className={qep.fieldInput}>{p.vendor}</div>
                        </div>
                        <div className={qep.field}>
                          <span className={qep.fieldLabel}>JUMLAH</span>
                          <div
                            className={`${qep.fieldInput}${qtyError ? " ring-1 ring-[#DC2626]" : ""}`}
                          >
                            {formatNumber(p.jumlah)}
                          </div>
                          {qtyError && (
                            <span role="alert" className="text-xs text-[#DC2626]">
                              {qtyError}{" "}
                              <FixButton onClick={() => openEditor(p)} disabled={Boolean(editor)} />
                            </span>
                          )}
                        </div>
                        <div className={qep.field}>
                          <span className={qep.fieldLabel}>SATUAN</span>
                          <div
                            className={`${qep.fieldInput}${unitError ? " ring-1 ring-[#DC2626]" : ""}`}
                          >
                            {p.satuan || "-"}
                          </div>
                          {unitError && (
                            <span role="alert" className="text-xs text-[#DC2626]">
                              {unitError}{" "}
                              <FixButton onClick={() => openEditor(p)} disabled={Boolean(editor)} />
                            </span>
                          )}
                        </div>
                      </div>
                      {p.noOffer ? (
                        <div className={qep.col}>
                          <p className="m-0 text-sm leading-6 text-dark-600">
                            Tidak ditawarkan ke klien. Harga jual Rp 0, dan baris ini tidak masuk ke
                            PO.
                          </p>
                        </div>
                      ) : (
                        <div className={qep.col}>
                          <div className={qep.field}>
                            <span className={qep.fieldLabel}>HARGA BELI SATUAN</span>
                            <div className={qep.fieldInput}>
                              {p.hargaBeli === null ? "-" : formatRp(p.hargaBeli)}
                            </div>
                          </div>
                          {pricing && (
                            <>
                              <div className={qep.field}>
                                <span className={qep.fieldLabel}>HARGA JUAL SATUAN</span>
                                <div className={qep.fieldInput}>{formatRp(p.hargaJual)}</div>
                              </div>
                              <div className={qep.field}>
                                <span className={qep.fieldLabel}>PROFIT PER SATUAN</span>
                                <div className={qep.fieldInput}>
                                  {formatRp(profit)}{" "}
                                  <span className={qep.profitPct}>({profitPct})</span>
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    <AuthorMarks createdBy={p.createdBy} editedBy={p.editedBy} />
                  </div>
                )
              })
            )}
            {totalPages > 1 && (
              <PageButtons
                currentPage={page}
                totalPages={totalPages}
                onPage={(n) => {
                  setProdPage(n)
                  // The new page starts above.
                  listTop.current?.scrollIntoView({ block: "start" })
                }}
                className="flex items-center justify-end gap-1"
                dimDisabled
              />
            )}
          </div>
        )}
      </div>

      {moving && (
        <MoveLineModal
          name={moving.line.nama || moving.line.requestedNama}
          position={moving.position}
          total={totalProds}
          onMove={(position) => {
            moveProduct?.(moving.line.id, position)
            setProdPage(Math.ceil(position / prodPageSize))
          }}
          onClose={() => setMoving(null)}
        />
      )}

      {/* Rincian Biaya */}
      <div className="rounded-lg border border-[rgba(204,195,216,0.1)] bg-dark-50 p-6">
        <div className="mb-5 text-[13px] font-bold uppercase tracking-[0.5px] text-[#6B7280]">
          Rincian Biaya
        </div>

        <div className="mb-5 flex flex-col gap-3">
          <div className={costRow}>
            <span>Jumlah Produk</span>
            <span className={costValue}>{totalProds} Produk</span>
          </div>
          <div className={costRow}>
            <span>Total Harga Beli</span>
            <span className={costValue}>{formatRp(summaryTotalHargaBeli)}</span>
          </div>
          {pricing && (
            <>
              <div className={costRow}>
                <span>Total</span>
                <span className={costValue}>{formatRp(summaryTotal)}</span>
              </div>
              {discounts.map((d, i) => (
                <div key={`${i}-${d.label}`} className={costRow}>
                  <span>{d.label}</span>
                  <span className="font-semibold text-[#10B981]">- {formatRp(d.amount)}</span>
                </div>
              ))}
              <div className={costRow}>
                <span>Sub Total</span>
                <span className={costValue}>{formatRp(summarySubTotal)}</span>
              </div>
              <div className={`${costRow} items-center`}>
                <span>{withPPN ? "Dengan PPN 12%" : "Tanpa PPN"}</span>
                {setWithPPN && <PpnSwitch on={withPPN} onChange={setWithPPN} />}
              </div>
              {withPPN && (
                <>
                  <div className={costRow}>
                    <span>DPP Nilai Lain</span>
                    <span className={costValue}>{formatRp(summaryDpp)}</span>
                  </div>
                  <div className={costRow}>
                    <span>PPN 12%</span>
                    <span className={costValue}>{formatRp(summaryPpn)}</span>
                  </div>
                  {!shippingPpn && Number(shippingCost) > 0 && (
                    <div className={costRow}>
                      <span>Ongkir tanpa PPN</span>
                      <span className={costValue}>{formatRp(Number(shippingCost))}</span>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>

        {pricing && (
          <>
            <div className="mb-4 h-px bg-[#E5E7EB]" />

            <div className="mb-5 flex justify-between text-[11px] font-bold text-[#6B7280]">
              <span className="uppercase">Total Estimasi Profit</span>
              <span className="text-xs text-primary-700">{formatRp(summaryProfit)}</span>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-bold uppercase tracking-[1px] text-[#6B7280]">
                Grand Total
              </span>
              <span className={totalFigure}>{formatRp(summaryGrandTotal)}</span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
