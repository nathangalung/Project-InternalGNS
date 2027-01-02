import { useState } from "react"
import { DateRangeFields } from "@/components/shared/DateRangeField"
import FilterFooter from "@/components/shared/FilterFooter"
import Modal from "@/components/shared/Modal"
import { rangeError } from "@/lib/date-range"
import { totalError } from "@/lib/list-search"
import { chip, ui } from "@/lib/ui"
import { PO_LABEL, PO_STATUS_ORDER } from "./PurchaseOrderDetail/poStatus"
import type { PoStatus } from "./types"

export type PoFilterValues = {
  startDate: string
  endDate: string
  statuses: PoStatus[]
  minTotal: string
  maxTotal: string
}

type PurchaseOrderFilterProps = {
  onClose: () => void
  onApply: (filters: PoFilterValues) => void
  initialValues?: PoFilterValues
  // Hidden when the role sees no total
  showTotalRange?: boolean
}

const DEFAULTS: PoFilterValues = {
  startDate: "",
  endDate: "",
  statuses: [],
  minTotal: "",
  maxTotal: "",
}

// PO_LABEL labels match badges.
const STATUS_OPTIONS: { value: PoStatus; label: string }[] = PO_STATUS_ORDER.map((value) => ({
  value,
  label: PO_LABEL[value],
}))

export default function PurchaseOrderFilter({
  onClose,
  onApply,
  initialValues,
  showTotalRange = true,
}: PurchaseOrderFilterProps) {
  const [startDate, setStartDate] = useState<string>(initialValues?.startDate ?? DEFAULTS.startDate)
  const [endDate, setEndDate] = useState<string>(initialValues?.endDate ?? DEFAULTS.endDate)
  const [activeStatuses, setActiveStatuses] = useState<PoStatus[]>(
    initialValues?.statuses ?? DEFAULTS.statuses,
  )
  const [minTotal, setMinTotal] = useState(initialValues?.minTotal ?? DEFAULTS.minTotal)
  const [maxTotal, setMaxTotal] = useState(initialValues?.maxTotal ?? DEFAULTS.maxTotal)

  const dirty =
    startDate !== DEFAULTS.startDate ||
    endDate !== DEFAULTS.endDate ||
    activeStatuses.length > 0 ||
    minTotal !== DEFAULTS.minTotal ||
    maxTotal !== DEFAULTS.maxTotal

  const toggleStatus = (s: PoStatus) =>
    setActiveStatuses((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))

  const handleReset = () => {
    setStartDate(DEFAULTS.startDate)
    setEndDate(DEFAULTS.endDate)
    setActiveStatuses([])
    setMinTotal(DEFAULTS.minTotal)
    setMaxTotal(DEFAULTS.maxTotal)
  }

  const handleApply = () => {
    onApply({ startDate, endDate, statuses: activeStatuses, minTotal, maxTotal })
    onClose()
  }

  return (
    <Modal
      title="Filter Purchase Order"
      onClose={onClose}
      footer={
        <FilterFooter
          onReset={handleReset}
          canReset={dirty}
          onCancel={onClose}
          onApply={handleApply}
          error={rangeError(startDate, endDate) ?? totalError(minTotal, maxTotal)}
        />
      }
    >
      <DateRangeFields
        heading="Rentang Tanggal"
        start={startDate}
        end={endDate}
        onChange={(start, end) => {
          setStartDate(start)
          setEndDate(end)
        }}
      />

      <div className={ui.modalSection}>
        <div className={ui.modalSectionHeading}>Status Purchase Order</div>
        <div className={ui.field}>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveStatuses([])}
              aria-pressed={activeStatuses.length === 0}
              className={chip(activeStatuses.length === 0)}
            >
              Semua
            </button>
            {STATUS_OPTIONS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                onClick={() => toggleStatus(value)}
                aria-pressed={activeStatuses.includes(value)}
                className={chip(activeStatuses.includes(value))}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {showTotalRange && (
        <div className={ui.modalSection}>
          <div className={ui.modalSectionHeading}>Rentang Total PO</div>
          <div className={ui.row2}>
            {[
              { id: "po-filter-min", label: "Min Total", value: minTotal, set: setMinTotal },
              { id: "po-filter-max", label: "Max Total", value: maxTotal, set: setMaxTotal },
            ].map(({ id, label, value, set }) => (
              <div className={ui.field} key={id}>
                <label htmlFor={id} className={ui.fieldLabel}>
                  {label}
                </label>
                <div className={ui.prefixWrap}>
                  <span className={ui.prefixLabel}>Rp</span>
                  <input
                    id={id}
                    className={ui.prefixInput}
                    type="text"
                    inputMode="numeric"
                    value={value}
                    onChange={(e) => set(e.target.value)}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  )
}
