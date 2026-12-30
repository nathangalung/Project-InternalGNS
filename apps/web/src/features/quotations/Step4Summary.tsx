import { useId, useState } from "react"
import EmailText from "@/components/shared/EmailText"
import PageButtons from "@/components/shared/PageButtons"
import { optionalCls } from "@/features/clients/ClientAdd/helpers"
import CountryName from "@/features/countries/CountryName"
import { formatAddress, formatNumber, formatPercent } from "@/lib/format"
import { clampPage, pageCount } from "@/lib/pagination"
import { entityLink, totalFigure, ui } from "@/lib/ui"
import { isValidAddress, optionalAddressError } from "@/lib/validation"
import type { DiscountLine } from "./discount"
import InternalNote from "./InternalNote"
import LineProblemList from "./LineProblemList"
import { anyUnchecked, type LineProblem, requestDiffers, requestedCode } from "./lines"
import RequestOffer from "./RequestOffer"
import type { Client } from "./Step1Client"
import { daysError, type ProductItem, termsError, termsReady } from "./wizard"
import { qe, qep } from "./wizard-styles"

// Quotation reference and terms.
type SummaryTerms = {
  jatuhTempo: string
  setJatuhTempo: (s: string) => void
  berlakuSampai: string
  setBerlakuSampai: (s: string) => void
  // The client's own RFQ or PO number
  clientRefNo: string
  setClientRefNo: (s: string) => void
}

// A PO's reference and terms.
type PoHeader = {
  clientRefNo: string
  setClientRefNo: (s: string) => void
  paymentTerms: string
  setPaymentTerms: (s: string) => void
}

type Step4SummaryProps = {
  // Absent on a PO.
  terms?: SummaryTerms
  // Only on a PO.
  poHeader?: PoHeader
  currentClient?: Client
  shippingAddress: string
  shippingTime: string
  shippingCost: string
  products: ProductItem[]
  formatRp: (n: number) => string
  summaryTotalHargaBeli: number
  // Every line, shipping included, before the discount
  summaryTotal: number
  // One row per discount step
  discounts: DiscountLine[]
  summarySubTotal: number
  summaryDpp: number
  summaryPpn: number
  // Taxed at 12%, or sold without PPN
  withPPN?: boolean
  // False bills shipping without PPN.
  shippingPpn?: boolean
  summaryProfit: number
  summaryGrandTotal: number
  // Lines a save refuses
  linesToFix?: LineProblem[]
  // Lines not ready to send
  linesToComplete?: LineProblem[]
  // Back to the product step
  onGoToProducts?: () => void
  // Shown while no product.
  noProductsText?: string
  // Other reasons a save is refused
  notices?: SummaryNotice[]
  // Another user holds the header
  readOnly?: boolean
  // False for non-pricing roles.
  pricing?: boolean
}

// A refusal with its fix
export type SummaryNotice = {
  text: string
  // Opens the step that fixes it
  go?: () => void
  goLabel?: string
}

const PAGE_SIZE = 5

const card = "rounded-lg border border-[rgba(204,195,216,0.2)] bg-white p-6"
const grid2 = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] *:min-w-0"
const grid3 = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] *:min-w-0"
const fieldLabel = "mb-1 text-[11px] font-semibold uppercase text-[#6B7280]"
const fieldValue = "text-sm font-medium text-[#111827] [overflow-wrap:break-word]"
const fieldValueSemibold = "text-sm font-semibold text-[#111827] [overflow-wrap:break-word]"
const fieldValueBold = "text-sm font-bold text-[#111827]"
const emptyValue = "text-sm font-medium italic text-dark-500"
const formLabel = "mb-2 block text-[11px] font-bold uppercase tracking-[0.5px] text-[#6B7280]"
const formInput = `box-border w-full rounded-md border border-[rgba(204,195,216,0.2)] bg-dark-50 px-4 py-3 text-sm text-[#111827] outline-none disabled:cursor-not-allowed disabled:opacity-60 ${ui.fieldFocus}`
const alertBox =
  "rounded-md border border-[rgba(239,68,68,0.18)] bg-[rgba(239,68,68,0.06)] px-3.5 py-2.5 text-xs font-medium text-[#DC2626]"
// Amber: saving still works
const noticeBox =
  "rounded-md border border-[rgba(245,158,11,0.3)] bg-[rgba(245,158,11,0.08)] px-3.5 py-2.5 text-xs font-medium text-[#92400E]"
const costRow = "flex justify-between text-xs text-[#4B5563]"
const costValue = "font-semibold text-[#111827]"

function termsFilled(t: SummaryTerms): boolean {
  return termsReady(t.jatuhTempo, t.berlakuSampai)
}

// The client's own reference.
function RefCard({
  value,
  onChange,
  hint,
  id,
  readOnly,
}: {
  value: string
  onChange: (s: string) => void
  hint: string
  id: string
  readOnly: boolean
}) {
  return (
    <>
      <h2 className={`${qe.sectionTitle} mb-3`}>Referensi Klien</h2>
      <div className={`${card} mb-6`}>
        <label htmlFor={`${id}-ref`} className={formLabel}>
          No. Referensi Klien <span className={optionalCls}>(Opsional)</span>
        </label>
        <input
          id={`${id}-ref`}
          type="text"
          maxLength={100}
          aria-describedby={`${id}-ref-hint`}
          placeholder="Nomor RFQ atau PO dari klien"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={readOnly}
          className={formInput}
        />
        <span id={`${id}-ref-hint`} className="mt-1 block text-xs text-dark-600">
          {hint}
        </span>
      </div>
    </>
  )
}

// The PO's own payment terms.
function PoTermsCard({ po, id, readOnly }: { po: PoHeader; id: string; readOnly: boolean }) {
  return (
    <>
      <h2 className={`${qe.sectionTitle} mb-3`}>Syarat Pembayaran</h2>
      <div className={card}>
        <label htmlFor={`${id}-terms`} className={formLabel}>
          Syarat Pembayaran <span className={optionalCls}>(Opsional)</span>
        </label>
        <input
          id={`${id}-terms`}
          type="text"
          maxLength={100}
          aria-describedby={`${id}-terms-hint`}
          placeholder="Contoh: 30 days"
          value={po.paymentTerms}
          onChange={(e) => po.setPaymentTerms(e.target.value)}
          disabled={readOnly}
          className={formInput}
        />
        <span id={`${id}-terms-hint`} className="mt-1 block text-xs text-dark-600">
          Dicetak di invoice. Jatuh tempo mengikuti jumlah hari di sini, atau 30 hari.
        </span>
      </div>
    </>
  )
}

// Tenggat Waktu Penawaran inputs.
function TermsCard({
  terms,
  id,
  readOnly,
}: {
  terms: SummaryTerms
  id: string
  readOnly: boolean
}) {
  const termsProblem = termsError(terms.jatuhTempo)
  const daysProblem = daysError(terms.berlakuSampai)
  return (
    <>
      <h2 className={`${qe.sectionTitle} mb-3`}>Tenggat Waktu Penawaran</h2>
      <div className={`${card} ${grid2} gap-6`}>
        <div>
          <label htmlFor={`${id}-tempo`} className={formLabel}>
            SYARAT PEMBAYARAN <span className="text-error">*</span>
          </label>
          <input
            id={`${id}-tempo`}
            type="text"
            maxLength={100}
            placeholder="Contoh: 30 atau Payment in Advance"
            value={terms.jatuhTempo}
            onChange={(e) => terms.setJatuhTempo(e.target.value)}
            disabled={readOnly}
            className={formInput}
            aria-invalid={termsProblem ? true : undefined}
            aria-describedby={`${id}-tempo-hint`}
          />
          <span
            id={`${id}-tempo-hint`}
            className={`mt-1 block text-xs ${termsProblem ? "text-error" : "text-dark-600"}`}
          >
            {termsProblem ?? "Angka saja berarti jumlah hari."}
          </span>
        </div>
        <div>
          <label htmlFor={`${id}-berlaku`} className={formLabel}>
            BERLAKU SAMPAI (HARI) <span className="text-error">*</span>
          </label>
          <input
            id={`${id}-berlaku`}
            type="number"
            min="1"
            max="365"
            placeholder="Masukkan jumlah hari"
            value={terms.berlakuSampai}
            onChange={(e) => terms.setBerlakuSampai(e.target.value)}
            disabled={readOnly}
            className={formInput}
            aria-invalid={daysProblem ? true : undefined}
            aria-describedby={daysProblem ? `${id}-berlaku-error` : undefined}
          />
          {daysProblem && (
            <span id={`${id}-berlaku-error`} className="mt-1 block text-xs text-error">
              {daysProblem}
            </span>
          )}
        </div>
      </div>
    </>
  )
}

// Notice line with a link
function NoticeHead({
  text,
  go,
  goLabel = "Ke Langkah Produk",
}: {
  text: string
  go?: () => void
  goLabel?: string
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span>{text}</span>
      {go && (
        <button
          type="button"
          onClick={go}
          className={`cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold ${entityLink()}`}
        >
          {goLabel}
        </button>
      )}
    </div>
  )
}

export default function Step4Summary({
  terms,
  poHeader,
  currentClient,
  shippingAddress,
  shippingTime,
  shippingCost,
  products,
  formatRp,
  summaryTotalHargaBeli,
  summaryTotal,
  discounts,
  summarySubTotal,
  summaryDpp,
  summaryPpn,
  withPPN = true,
  shippingPpn = true,
  summaryProfit,
  summaryGrandTotal,
  linesToFix = [],
  linesToComplete = [],
  onGoToProducts,
  noProductsText,
  notices = [],
  readOnly = false,
  pricing = true,
}: Step4SummaryProps) {
  const id = useId()
  const [prodPage, setProdPage] = useState(1)
  const [prodExpanded, setProdExpanded] = useState(true)

  const totalPages = pageCount(products.length, PAGE_SIZE)
  // Removed lines can shrink pages.
  const page = clampPage(prodPage, totalPages)
  const pageSlice = products.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const hasContent = products.length > 0 || isValidAddress(shippingAddress)
  const addressError = optionalAddressError(shippingAddress)
  const noProducts = noProductsText !== undefined && products.length === 0
  const hasNotices =
    linesToFix.length > 0 || linesToComplete.length > 0 || noProducts || notices.length > 0

  return (
    <div className={qe.stepContent}>
      {(terms || poHeader || hasNotices) && (
        <div>
          {terms && (
            <RefCard
              value={terms.clientRefNo}
              onChange={terms.setClientRefNo}
              hint="Dicetak sebagai Your Ref No. di PDF quotation."
              id={id}
              readOnly={readOnly}
            />
          )}
          {poHeader && (
            <RefCard
              value={poHeader.clientRefNo}
              onChange={poHeader.setClientRefNo}
              hint="Tampil di PO dan invoice. Quotation tetap memakai referensinya sendiri."
              id={id}
              readOnly={readOnly || !pricing}
            />
          )}
          {poHeader && <PoTermsCard po={poHeader} id={id} readOnly={readOnly || !pricing} />}
          {terms && <TermsCard terms={terms} id={id} readOnly={readOnly} />}
          {noProducts && (
            <div role="alert" className={`${alertBox} mt-2.5`}>
              <NoticeHead text={noProductsText} go={onGoToProducts} />
            </div>
          )}
          {notices.map((n) => (
            <div key={n.text} role="alert" className={`${alertBox} mt-2.5`}>
              <NoticeHead text={n.text} go={n.go} goLabel={n.goLabel} />
            </div>
          ))}
          {linesToFix.length > 0 && (
            <div role="alert" className={`${alertBox} mt-2.5`}>
              <NoticeHead
                text={`${linesToFix.length} produk perlu diperbaiki sebelum disimpan.`}
                go={onGoToProducts}
              />
              <LineProblemList lines={linesToFix} />
            </div>
          )}
          {linesToComplete.length > 0 && (
            <div role="status" className={`${noticeBox} mt-2.5`}>
              <NoticeHead
                text={
                  anyUnchecked(linesToComplete)
                    ? `${linesToComplete.length} produk belum siap dikirim. Quotation tetap tersimpan sebagai Draf, tetapi harus dilengkapi dan dicek sebelum dikirim.`
                    : `${linesToComplete.length} produk belum lengkap. Quotation tetap tersimpan sebagai Draf, tetapi harus dilengkapi sebelum dikirim.`
                }
                go={onGoToProducts}
              />
              <LineProblemList lines={linesToComplete} />
            </div>
          )}
          {terms && !termsFilled(terms) && (
            <div className={`${alertBox} mt-2.5`}>
              Isi syarat pembayaran dan masa berlaku dengan benar sebelum menyimpan.
            </div>
          )}
        </div>
      )}

      {/* Ringkasan Klien */}
      <div>
        <h2 className={`${qe.sectionTitle} mb-3`}>Ringkasan Klien</h2>
        <div className="overflow-hidden rounded-lg border border-[rgba(204,195,216,0.2)] bg-white">
          {/* Card header with avatar */}
          <div className="flex items-center gap-4 border-b border-[rgba(204,195,216,0.15)] bg-[linear-gradient(135deg,rgba(99,14,212,0.04)_0%,rgba(99,14,212,0.01)_100%)] px-6 py-5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[rgba(99,14,212,0.12)]">
              <span className="text-base font-extrabold tracking-[-0.5px] text-primary-700">
                {currentClient?.initials || "-"}
              </span>
            </div>
            <div className="min-w-0">
              <div className="mb-1 text-base font-bold text-[#111827]">
                {currentClient?.name || "-"}
              </div>
              <span className="text-xs font-medium text-[#6B7280]">
                <CountryName code={currentClient?.country} />
              </span>
            </div>
          </div>

          {/* Contact & legal info */}
          <div className="border-b border-[rgba(204,195,216,0.15)] px-6 py-5">
            <div className="mb-4 text-[10px] font-bold uppercase tracking-[1px] text-dark-500">
              Kontak &amp; Legalitas
            </div>
            <div className={`${grid3} gap-x-6 gap-y-5`}>
              <div>
                <div className={fieldLabel}>Narahubung</div>
                <div className={fieldValueSemibold}>{currentClient?.narahubung || "-"}</div>
              </div>
              <div>
                <div className={fieldLabel}>Nomor Telepon</div>
                <div className={fieldValue}>{currentClient?.phone || "-"}</div>
              </div>
              <div>
                <div className={fieldLabel}>Email Kontak</div>
                <div className={fieldValue}>
                  {currentClient?.email ? <EmailText email={currentClient.email} /> : "-"}
                </div>
              </div>
              <div>
                <div className={fieldLabel}>Nomor TKU</div>
                <div className={currentClient?.nomorTKU ? fieldValue : emptyValue}>
                  {currentClient?.nomorTKU || "Belum diisi"}
                </div>
              </div>
              <div>
                <div className={fieldLabel}>NPWP</div>
                <div className={currentClient?.npwp ? fieldValue : emptyValue}>
                  {currentClient?.npwp || "Belum diisi"}
                </div>
              </div>
            </div>
          </div>

          {/* Addresses */}
          <div className={`${grid2} gap-6 px-6 py-5`}>
            <div>
              <div className={fieldLabel}>Lokasi Perusahaan</div>
              <div
                className={`mt-1 text-[13px] font-medium leading-[1.6] ${
                  currentClient?.lokasi ? "text-[#374151]" : "italic text-dark-500"
                }`}
              >
                {formatAddress(currentClient?.lokasi) || "Belum diisi"}
              </div>
            </div>
            <div>
              <div className={fieldLabel}>Alamat Pengiriman Barang</div>
              <div
                className={`mt-1 text-[13px] font-medium leading-[1.6] ${
                  shippingAddress ? "text-[#374151]" : "italic text-dark-500"
                }`}
              >
                {formatAddress(shippingAddress) || "Belum diisi"}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Ringkasan Penawaran */}
      <div>
        <h2 className={`${qe.sectionTitle} mb-3`}>Ringkasan Penawaran</h2>

        {!hasContent && noProductsText === undefined && (
          <div className={`${alertBox} mb-5`}>
            Isi minimal satu produk atau informasi pengiriman sebelum menyimpan.
          </div>
        )}
        {addressError && (
          <div role="alert" className={`${alertBox} mb-5`}>
            Alamat pengiriman: {addressError}
          </div>
        )}

        {/* Shipping detail (when set) */}
        {(shippingAddress || shippingTime || shippingCost) && (
          <div className={`${card} ${grid2} mb-6 gap-6`}>
            <div>
              <div className={fieldLabel}>WAKTU PENGIRIMAN (HARI)</div>
              <div className={`${fieldValue} mt-1`}>
                {shippingTime ? `${shippingTime} hari` : "-"}
              </div>
            </div>
            {pricing && (
              <div>
                <div className={fieldLabel}>BIAYA PENGIRIMAN</div>
                <div className={`${fieldValueBold} mt-1`}>
                  {formatRp(Number(shippingCost) || 0)}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Detail Produk, collapsible */}
        {products.length > 0 && (
          <div className="mb-6">
            {/* Header row */}
            <div
              className={`flex flex-wrap items-center justify-between gap-3 border border-[rgba(204,195,216,0.2)] bg-white px-5 py-3.5 ${
                prodExpanded ? "rounded-t-lg border-b-[rgba(204,195,216,0.15)]" : "rounded-lg"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-bold uppercase tracking-[0.5px] text-[#111827]">
                  Detail Produk
                </span>
                <span className="text-xs font-medium text-dark-500">{products.length} produk</span>
              </div>
              <div className="flex items-center gap-3">
                {/* Pagination, always visible */}
                <PageButtons
                  currentPage={page}
                  totalPages={totalPages}
                  onPage={setProdPage}
                  dimDisabled
                />
                {/* Toggle */}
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
                    className={`motion-safe:transition-transform motion-safe:duration-200 ${
                      prodExpanded ? "" : "rotate-180"
                    }`}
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

            {/* Product cards */}
            {prodExpanded && (
              <div className="rounded-b-lg border border-t-0 border-[rgba(204,195,216,0.2)] bg-white p-5">
                <div className="flex flex-col gap-4">
                  {pageSlice.map((p, i) => {
                    const globalIndex = (page - 1) * PAGE_SIZE + i + 1
                    const cost = p.hargaBeli ?? 0
                    const profit = p.hargaJual - cost
                    const profitPct = formatPercent(cost > 0 ? (profit / cost) * 100 : 0)
                    const requestNama = p.requestedNama || p.nama
                    const requestKode = requestedCode(p)
                    const isDifferent = requestDiffers(p)
                    return (
                      <div key={p.id} className={`${qep.card} mb-0`}>
                        <div className={qep.cardHeader}>
                          <div className={qep.cardMeta}>
                            <span className={qep.cardLabel}>PRODUK {globalIndex}</span>
                          </div>
                        </div>
                        <RequestOffer
                          request={{ kode: requestKode, nama: requestNama }}
                          offer={{ kode: p.kodeImpa, nama: p.nama }}
                          differs={isDifferent}
                          noOffer={p.noOffer}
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
                              <div className={qep.fieldInput}>{formatNumber(p.jumlah)}</div>
                            </div>
                            <div className={qep.field}>
                              <span className={qep.fieldLabel}>SATUAN</span>
                              <div className={qep.fieldInput}>{p.satuan}</div>
                            </div>
                          </div>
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
                        </div>
                      </div>
                    )
                  })}
                </div>
                {totalPages > 1 && (
                  <PageButtons
                    currentPage={page}
                    totalPages={totalPages}
                    onPage={setProdPage}
                    className="mt-4 flex items-center justify-end gap-1"
                    dimDisabled
                  />
                )}
              </div>
            )}
          </div>
        )}

        {/* Summary totals */}
        <div className="rounded-lg border border-[rgba(204,195,216,0.1)] bg-dark-50 p-6">
          <div className="mb-5 text-[13px] font-bold uppercase tracking-[0.5px] text-[#6B7280]">
            Rincian Biaya
          </div>

          <div className="mb-5 flex flex-col gap-3">
            <div className={costRow}>
              <span>Jumlah Produk</span>
              <span className={costValue}>{products.length} Produk</span>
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
                {withPPN ? (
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
                ) : (
                  <div className={costRow}>
                    <span>PPN</span>
                    <span className={costValue}>Tanpa PPN</span>
                  </div>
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
    </div>
  )
}
