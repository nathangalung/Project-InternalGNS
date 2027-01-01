import { useId } from "react"
import { optionalCls } from "@/features/clients/ClientAdd/clientAddForm"
import { entityLink, ui } from "@/lib/ui"
import { isValidAddress, optionalAddressError } from "@/lib/validation"
import { toSummaryRow } from "./adapters"
import type { DiscountLine } from "./discount"
import LineProblemList from "./LineProblemList"
import { anyUnchecked, type LineProblem } from "./lines"
import ClientSummaryCard from "./QuotationDetail/ClientSummaryCard"
import CostBreakdown from "./QuotationDetail/CostBreakdown"
import ProductTable from "./QuotationDetail/ProductTable"
import ShippingSummary from "./QuotationDetail/ShippingSummary"
import type { Client } from "./Step1Client"
import { daysError, type ProductItem, termsError, termsReady } from "./wizard"
import { wizardClasses } from "./wizard-styles"

// Quotation reference and terms.
type SummaryTerms = {
  paymentTerms: string
  setPaymentTerms: (s: string) => void
  validityDays: string
  setValidityDays: (s: string) => void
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
  summaryTotalCost: number
  // Every line, shipping included, before the discount
  summaryTotal: number
  // A row per discount step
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

const inputCls = `${ui.fieldInput} ${ui.disabledField}`
const hintCls = "text-[13px]"
// Amber: saving still works
const noticeBox =
  "rounded-lg border border-warning/40 bg-warning/6 px-4 py-3 text-sm text-accent-800"

function termsFilled(t: SummaryTerms): boolean {
  return termsReady(t.paymentTerms, t.validityDays)
}

// The client's own reference.
function RefField({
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
    <div className={ui.field}>
      <label htmlFor={`${id}-ref`} className={ui.fieldLabel}>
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
        className={inputCls}
      />
      <span id={`${id}-ref-hint`} className={`${hintCls} text-dark-600`}>
        {hint}
      </span>
    </div>
  )
}

// The PO's own payment terms.
function PoTermsField({ po, id, readOnly }: { po: PoHeader; id: string; readOnly: boolean }) {
  return (
    <div className={ui.field}>
      <label htmlFor={`${id}-terms`} className={ui.fieldLabel}>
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
        className={inputCls}
      />
      <span id={`${id}-terms-hint`} className={`${hintCls} text-dark-600`}>
        Dicetak di invoice. Jatuh tempo mengikuti jumlah hari di sini, atau 30 hari.
      </span>
    </div>
  )
}

// Payment terms and validity inputs.
function TermsFields({
  terms,
  id,
  readOnly,
}: {
  terms: SummaryTerms
  id: string
  readOnly: boolean
}) {
  const termsProblem = termsError(terms.paymentTerms)
  const daysProblem = daysError(terms.validityDays)
  return (
    <>
      <div className={ui.field}>
        <label htmlFor={`${id}-payment-terms`} className={ui.fieldLabel}>
          Syarat Pembayaran <span className="text-error">*</span>
        </label>
        <input
          id={`${id}-payment-terms`}
          type="text"
          maxLength={100}
          placeholder="Contoh: 30 atau Payment in Advance"
          value={terms.paymentTerms}
          onChange={(e) => terms.setPaymentTerms(e.target.value)}
          disabled={readOnly}
          className={inputCls}
          aria-invalid={termsProblem ? true : undefined}
          aria-describedby={`${id}-payment-terms-hint`}
        />
        <span
          id={`${id}-payment-terms-hint`}
          className={`${hintCls} ${termsProblem ? "text-error" : "text-dark-600"}`}
        >
          {termsProblem ?? "Angka saja berarti jumlah hari."}
        </span>
      </div>
      <div className={ui.field}>
        <label htmlFor={`${id}-validity`} className={ui.fieldLabel}>
          Masa Berlaku (Hari) <span className="text-error">*</span>
        </label>
        <input
          id={`${id}-validity`}
          type="number"
          min="1"
          max="365"
          placeholder="Masukkan jumlah hari"
          value={terms.validityDays}
          onChange={(e) => terms.setValidityDays(e.target.value)}
          disabled={readOnly}
          className={inputCls}
          aria-invalid={daysProblem ? true : undefined}
          aria-describedby={daysProblem ? `${id}-validity-error` : undefined}
        />
        {daysProblem && (
          <span id={`${id}-validity-error`} className={`${hintCls} text-error`}>
            {daysProblem}
          </span>
        )}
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
          className={`cursor-pointer border-0 bg-transparent p-0 text-sm font-semibold ${entityLink()}`}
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
  summaryTotalCost,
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
  const hasContent = products.length > 0 || isValidAddress(shippingAddress)
  const addressError = optionalAddressError(shippingAddress)
  const noProducts = noProductsText !== undefined && products.length === 0

  return (
    <div className={wizardClasses.stepContent}>
      {(terms || poHeader) && (
        <section>
          <h2 className={`${ui.sectionTitle} mb-3`}>Referensi dan Syarat</h2>
          <div
            className={`${ui.panel} grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-5`}
          >
            {terms && (
              <>
                <RefField
                  value={terms.clientRefNo}
                  onChange={terms.setClientRefNo}
                  hint="Dicetak sebagai Your Ref No. di PDF quotation."
                  id={id}
                  readOnly={readOnly}
                />
                <TermsFields terms={terms} id={id} readOnly={readOnly} />
              </>
            )}
            {poHeader && (
              <>
                <RefField
                  value={poHeader.clientRefNo}
                  onChange={poHeader.setClientRefNo}
                  hint="Tampil di PO dan invoice. Quotation tetap memakai referensinya sendiri."
                  id={id}
                  readOnly={readOnly || !pricing}
                />
                <PoTermsField po={poHeader} id={id} readOnly={readOnly || !pricing} />
              </>
            )}
          </div>
        </section>
      )}
      {noProducts && (
        <div role="alert" className={ui.alert}>
          <NoticeHead text={noProductsText} go={onGoToProducts} />
        </div>
      )}
      {notices.map((n) => (
        <div key={n.text} role="alert" className={ui.alert}>
          <NoticeHead text={n.text} go={n.go} goLabel={n.goLabel} />
        </div>
      ))}
      {linesToFix.length > 0 && (
        <div role="alert" className={ui.alert}>
          <NoticeHead
            text={`Ada ${linesToFix.length} produk yang perlu diperbaiki sebelum disimpan.`}
            go={onGoToProducts}
          />
          <LineProblemList lines={linesToFix} />
        </div>
      )}
      {linesToComplete.length > 0 && (
        <div role="status" className={noticeBox}>
          <NoticeHead
            text={
              anyUnchecked(linesToComplete)
                ? `Ada ${linesToComplete.length} produk belum siap dikirim. Quotation tetap tersimpan sebagai Draf, tetapi harus dilengkapi dan dicek sebelum dikirim.`
                : `Ada ${linesToComplete.length} produk belum lengkap. Quotation tetap tersimpan sebagai Draf, tetapi harus dilengkapi sebelum dikirim.`
            }
            go={onGoToProducts}
          />
          <LineProblemList lines={linesToComplete} />
        </div>
      )}
      {terms && !termsFilled(terms) && (
        <div className={ui.alert}>
          Isi syarat pembayaran dan masa berlaku dengan benar sebelum menyimpan.
        </div>
      )}
      {!hasContent && noProductsText === undefined && (
        <div className={ui.alert}>
          Isi minimal 1 produk atau informasi pengiriman sebelum menyimpan.
        </div>
      )}
      {addressError && (
        <div role="alert" className={ui.alert}>
          Alamat pengiriman: {addressError}
        </div>
      )}

      <ClientSummaryCard clientName={currentClient?.name || "-"} clientCard={currentClient} />
      <ShippingSummary
        shipping={{
          name: "",
          address: shippingAddress,
          days: Number(shippingTime) || undefined,
          unitPrice: Number(shippingCost) || 0,
        }}
        showPrice={pricing}
      />
      <ProductTable
        products={products.map(toSummaryRow)}
        showVendor
        showCost
        showProfit={false}
        showPrices={pricing}
      />
      <CostBreakdown
        showPrices={pricing}
        total={summaryTotal}
        discounts={discounts}
        subTotal={summarySubTotal}
        otherTaxBase={summaryDpp}
        ppn12={summaryPpn}
        withPPN={withPPN}
        shippingPpn={shippingPpn}
        shipping={Number(shippingCost)}
        totalCost={summaryTotalCost}
        totalProfit={summaryProfit}
        grandTotal={summaryGrandTotal}
      />
    </div>
  )
}
