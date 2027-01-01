import { useId, useState } from "react"
import { IconCalendar } from "@/components/document/icons"
import { DATE_PRESETS, DateInput } from "@/components/shared/DateRangeField"
import FilterFooter from "@/components/shared/FilterFooter"
import Modal from "@/components/shared/Modal"
import { type DatePreset, presetRange, rangeError } from "@/lib/date-range"
import { totalError } from "@/lib/list-search"
import { chip, presetChip, ui } from "@/lib/ui"
import { QUOTATION_STATUS_LABELS, type QuotationStatusLabel } from "./status"

export type { DatePreset }
export type StatusFilter = QuotationStatusLabel

type QuotationFilterProps = {
  onClose: () => void
  onApply?: (filters: {
    preset: DatePreset
    startDate: string
    endDate: string
    statuses: StatusFilter[]
    minTotal: string
    maxTotal: string
  }) => void
  initialValues?: {
    preset: DatePreset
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
  const seed = presetRange("last-30-days")
  const [preset, setPreset] = useState<DatePreset>(initialValues?.preset ?? "all")
  const [startDate, setStartDate] = useState<string>(initialValues?.startDate ?? seed.start)
  const [endDate, setEndDate] = useState<string>(initialValues?.endDate ?? seed.end)
  const [activeStatuses, setActiveStatuses] = useState<StatusFilter[]>(
    initialValues?.statuses ?? [],
  )
  const [minTotal, setMinTotal] = useState(initialValues?.minTotal ?? "")
  const [maxTotal, setMaxTotal] = useState(initialValues?.maxTotal ?? "")

  function pickPreset(p: DatePreset) {
    setPreset(p)
    if (p !== "custom") {
      const r = presetRange(p)
      setStartDate(r.start)
      setEndDate(r.end)
    }
  }

  const toggleStatus = (s: StatusFilter) =>
    setActiveStatuses((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))

  const dirty = preset !== "all" || activeStatuses.length > 0 || minTotal !== "" || maxTotal !== ""

  const handleReset = () => {
    pickPreset("all")
    setActiveStatuses([])
    setMinTotal("")
    setMaxTotal("")
  }

  const dateHeadingId = useId()
  const statusHeadingId = useId()
  const amountId = useId()

  const handleApply = () => {
    onApply?.({ preset, startDate, endDate, statuses: activeStatuses, minTotal, maxTotal })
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
      {/* Rentang Tanggal */}
      <div className={ui.modalSection}>
        <div id={dateHeadingId} className={ui.modalSectionHeading}>
          Rentang Tanggal
        </div>

        <div className={ui.field}>
          <fieldset
            aria-labelledby={dateHeadingId}
            className="m-0 min-w-0 border-0 p-0 grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2"
          >
            {DATE_PRESETS.map(({ key, label }) => {
              const isActive = preset === key
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => pickPreset(key)}
                  aria-pressed={isActive}
                  className={presetChip(isActive)}
                >
                  {label}
                  {key === "custom" ? (
                    <span className={isActive ? "text-primary-700" : "text-dark-500"}>
                      <IconCalendar />
                    </span>
                  ) : isActive ? (
                    <svg aria-hidden="true" width="14" height="11" viewBox="0 0 14 11" fill="none">
                      <path
                        d="M1 5.5L4.5 9L13 1"
                        stroke="var(--color-primary-700)"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  ) : null}
                </button>
              )
            })}
          </fieldset>
        </div>

        <div className={ui.row2}>
          <DateInput
            label="Tanggal Mulai"
            value={startDate}
            onChange={(v) => {
              setStartDate(v)
              setPreset("custom")
            }}
          />
          <DateInput
            label="Tanggal Selesai"
            value={endDate}
            onChange={(v) => {
              setEndDate(v)
              setPreset("custom")
            }}
          />
        </div>
      </div>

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
