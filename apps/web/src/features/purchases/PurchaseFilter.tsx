import { useId, useState } from "react"
import FilterFooter from "@/components/shared/FilterFooter"
import Modal from "@/components/shared/Modal"
import { rangeError } from "@/lib/date-range"
import { focusInvalid } from "@/lib/focus-invalid"
import { chip, ui } from "@/lib/ui"
import { PURCHASE_FILTERS, PURCHASE_STATUSES, type PurchaseFilterValues } from "./list-search"
import { VendorPicker } from "./Pickers"
import { PURCHASE_STATUS_LABEL } from "./purchaseStatus"

type PurchaseFilterProps = {
  initialValues: PurchaseFilterValues
  // Name of the filtered vendor
  vendorName?: string
  onApply: (filters: PurchaseFilterValues) => void
  onClose: () => void
}

// Daftar Pembelian filters.
export default function PurchaseFilter({
  initialValues,
  vendorName = "",
  onApply,
  onClose,
}: PurchaseFilterProps) {
  const [f, setF] = useState(initialValues)
  const [vendor, setVendor] = useState(
    initialValues.vendorId ? { id: initialValues.vendorId, name: vendorName } : null,
  )
  const [query, setQuery] = useState(vendor?.name ?? "")
  // Remounts the picker empty
  const [cleared, setCleared] = useState(0)
  const [tried, setTried] = useState(false)
  const unpicked = query.trim() !== "" && vendor === null
  const range = tried ? rangeError(f.dateFrom, f.dateTo) : null
  const id = useId()
  const dirty = JSON.stringify(f) !== JSON.stringify(PURCHASE_FILTERS)

  return (
    <Modal
      title="Filter Pembelian"
      onClose={onClose}
      footer={
        <FilterFooter
          onReset={() => {
            setF(PURCHASE_FILTERS)
            setVendor(null)
            setQuery("")
            setCleared((n) => n + 1)
          }}
          canReset={dirty || query !== ""}
          onCancel={onClose}
          onApply={() => {
            setTried(true)
            // Typed text alone filters nothing
            if (unpicked || rangeError(f.dateFrom, f.dateTo)) return focusInvalid()
            onApply(f)
            onClose()
          }}
        />
      }
    >
      <div className={ui.modalSection}>
        <div id={`${id}-status`} className={ui.modalSectionHeading}>
          Status
        </div>
        <fieldset
          aria-labelledby={`${id}-status`}
          className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0"
        >
          {PURCHASE_STATUSES.map((s) => {
            const on = f.statuses.includes(s)
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                className={chip(on)}
                onClick={() =>
                  setF((p) => ({
                    ...p,
                    statuses: on ? p.statuses.filter((x) => x !== s) : [...p.statuses, s],
                  }))
                }
              >
                {PURCHASE_STATUS_LABEL[s]}
              </button>
            )
          })}
        </fieldset>
        <label className="mt-3 flex items-center gap-2 text-sm text-dark-700">
          <input
            type="checkbox"
            checked={f.noFile}
            onChange={(e) => setF((p) => ({ ...p, noFile: e.target.checked }))}
          />
          Hanya yang belum ada berkas nota
        </label>
      </div>

      <div className={ui.modalSection}>
        <div className={ui.field}>
          <label htmlFor={`${id}-vendor`} className={ui.fieldLabel}>
            Vendor
          </label>
          <VendorPicker
            key={cleared}
            value={vendor}
            onQuery={setQuery}
            invalid={tried && unpicked}
            describedBy={tried && unpicked ? `${id}-vendor-error` : undefined}
            onPick={(v) => {
              setVendor(v)
              setF((p) => ({ ...p, vendorId: v?.id ?? null }))
            }}
            inputId={`${id}-vendor`}
            className={`${ui.fieldInput} pr-9! font-sans`}
          />
          {tried && unpicked && (
            <p id={`${id}-vendor-error`} role="alert" className={`m-0 ${ui.fieldError}`}>
              Pilih vendor dari daftar.
            </p>
          )}
        </div>
      </div>

      <div className={`${ui.modalSection} ${ui.row2}`}>
        <div className={ui.field}>
          <label htmlFor={`${id}-from`} className={ui.fieldLabel}>
            Dari Tanggal
          </label>
          <input
            id={`${id}-from`}
            type="date"
            className={`${ui.fieldInput} font-sans`}
            value={f.dateFrom}
            onChange={(e) => {
              setF((p) => ({ ...p, dateFrom: e.target.value }))
              setTried(false)
            }}
          />
        </div>
        <div className={ui.field}>
          <label htmlFor={`${id}-to`} className={ui.fieldLabel}>
            Sampai Tanggal
          </label>
          <input
            id={`${id}-to`}
            type="date"
            className={`${ui.fieldInput} font-sans`}
            value={f.dateTo}
            aria-invalid={range ? true : undefined}
            aria-describedby={range ? `${id}-range` : undefined}
            onChange={(e) => {
              setF((p) => ({ ...p, dateTo: e.target.value }))
              setTried(false)
            }}
          />
          {range && (
            <p id={`${id}-range`} role="alert" className={`m-0 ${ui.fieldError}`}>
              {range}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
