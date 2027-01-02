import { useId, useState } from "react"
import { DateRangeFields } from "@/components/shared/DateRangeField"
import FilterFooter from "@/components/shared/FilterFooter"
import Modal from "@/components/shared/Modal"
import { rangeError } from "@/lib/date-range"
import { totalError } from "@/lib/list-search"
import { chip, ui } from "@/lib/ui"
import { QUOTATION_STATUS_LABELS, type QuotationStatusLabel } from "./status"

export type StatusFilter = QuotationStatusLabel

type QuotationFilterProps = {
  onClose: () => void
  onApply?: (filters: {
    startDate: string
    endDate: string
    statuses: StatusFilter[]
    minTotal: string
    maxTotal: string
  }) => void
  initialValues?: {
    startDate?: string
    endDate?: string
    statuses: StatusFilter[]
    minTotal: string
    maxTotal: string
  }
  // Hidden for roles seeing no total.
  showTotalRange?: boolean
}

export default function QuotationFilter({
  onClose,
  onApply,
  initialValues,
  showTotalRange = true,
}: QuotationFilterProps) {
  const [startDate, setStartDate] = useState<string>(initialValues?.startDate ?? "")
  const [endDate, setEndDate] = useState<string>(initialValues?.endDate ?? "")
  const [activeStatuses, setActiveStatuses] = useState<StatusFilter[]>(
    initialValues?.statuses ?? [],
  )
  const [minTotal, setMinTotal] = useState(initialValues?.minTotal ?? "")
  const [maxTotal, setMaxTotal] = useState(initialValues?.maxTotal ?? "")

  const toggleStatus = (s: StatusFilter) =>
    setActiveStatuses((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))

  const dirty =
    startDate !== "" ||
    endDate !== "" ||
    activeStatuses.length > 0 ||
    minTotal !== "" ||
    maxTotal !== ""

  const handleReset = () => {
    setStartDate("")
    setEndDate("")
    setActiveStatuses([])
    setMinTotal("")
    setMaxTotal("")
  }

  const statusHeadingId = useId()
  const amountId = useId()

  const handleApply = () => {
    onApply?.({ startDate, endDate, statuses: activeStatuses, minTotal, maxTotal })
    onClose()
  }

  return (
    <Modal
      title="Filter Quotation"
      onClose={onClose}
      footer={
        <FilterFooter
          canReset={dirty}
          onReset={handleReset}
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

      {/* Status Quotation */}
      <div className={ui.modalSection}>
        <div id={statusHeadingId} className={ui.modalSectionHeading}>
          Status Quotation
        </div>
        <div className={ui.field}>
          <fieldset
            aria-labelledby={statusHeadingId}
            className="m-0 min-w-0 border-0 p-0 flex flex-wrap gap-2"
          >
            {(() => {
              const allActive = activeStatuses.length === 0
              return (
                <button
                  type="button"
                  onClick={() => setActiveStatuses([])}
                  aria-pressed={allActive}
                  className={chip(allActive)}
                >
                  Semua
                </button>
              )
            })()}
            {QUOTATION_STATUS_LABELS.map((s) => {
              const isActive = activeStatuses.includes(s)
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => toggleStatus(s)}
                  aria-pressed={isActive}
                  className={chip(isActive)}
                >
                  {s}
                </button>
              )
            })}
          </fieldset>
        </div>
      </div>

      {/* Rentang Total Quotation */}
      {showTotalRange && (
        <div className={ui.modalSection}>
          <div className={ui.modalSectionHeading}>Rentang Total Quotation</div>
          <div className={ui.row2}>
            {[
              { key: "min", label: "Min Total", value: minTotal, set: setMinTotal },
              { key: "max", label: "Max Total", value: maxTotal, set: setMaxTotal },
            ].map(({ key, label, value, set }) => (
              <div className={ui.field} key={key}>
                <label htmlFor={`${amountId}-${key}`} className={ui.fieldLabel}>
                  {label}
                </label>
                <div className={ui.prefixWrap}>
                  <span className={ui.prefixLabel}>Rp</span>
                  <input
                    id={`${amountId}-${key}`}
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
