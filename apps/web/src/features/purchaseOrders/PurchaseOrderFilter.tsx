import { useState } from "react"
import { IconCalendar } from "@/components/document/icons"
import { DATE_PRESETS, DateInput } from "@/components/shared/DateRangeField"
import FilterFooter from "@/components/shared/FilterFooter"
import Modal from "@/components/shared/Modal"
import { type DatePreset, presetRange, rangeError } from "@/lib/date-range"
import { totalError } from "@/lib/list-search"
import { chip, presetChip, ui } from "@/lib/ui"
import { PO_LABEL, PO_STATUS_ORDER } from "./PurchaseOrderDetail/poStatus"
import type { PoStatus } from "./types"

export type { DatePreset }

export type PoFilterValues = {
  preset: DatePreset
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

const seed = presetRange("last-30-days")
const DEFAULTS: PoFilterValues = {
  preset: "all",
  startDate: seed.start,
  endDate: seed.end,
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
  const [preset, setPreset] = useState<DatePreset>(initialValues?.preset ?? DEFAULTS.preset)
  const [startDate, setStartDate] = useState<string>(initialValues?.startDate ?? DEFAULTS.startDate)
  const [endDate, setEndDate] = useState<string>(initialValues?.endDate ?? DEFAULTS.endDate)
  const [activeStatuses, setActiveStatuses] = useState<PoStatus[]>(
    initialValues?.statuses ?? DEFAULTS.statuses,
  )
  const [minTotal, setMinTotal] = useState(initialValues?.minTotal ?? DEFAULTS.minTotal)
  const [maxTotal, setMaxTotal] = useState(initialValues?.maxTotal ?? DEFAULTS.maxTotal)

  const dirty =
    preset !== DEFAULTS.preset ||
    startDate !== DEFAULTS.startDate ||
    endDate !== DEFAULTS.endDate ||
    activeStatuses.length > 0 ||
    minTotal !== DEFAULTS.minTotal ||
    maxTotal !== DEFAULTS.maxTotal

  function handlePresetClick(next: DatePreset) {
    setPreset(next)
    if (next !== "custom") {
      const range = presetRange(next)
      setStartDate(range.start)
      setEndDate(range.end)
    }
  }

  function handleStartChange(v: string) {
    setStartDate(v)
    setPreset("custom")
  }
  function handleEndChange(v: string) {
    setEndDate(v)
    setPreset("custom")
  }

  const toggleStatus = (s: PoStatus) =>
    setActiveStatuses((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))

  const handleReset = () => {
    setPreset(DEFAULTS.preset)
    setStartDate(DEFAULTS.startDate)
    setEndDate(DEFAULTS.endDate)
    setActiveStatuses([])
    setMinTotal(DEFAULTS.minTotal)
    setMaxTotal(DEFAULTS.maxTotal)
  }

  const handleApply = () => {
    onApply({ preset, startDate, endDate, statuses: activeStatuses, minTotal, maxTotal })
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
      <div className={ui.modalSection}>
        <div className={ui.modalSectionHeading}>Rentang Tanggal</div>
        <div className={ui.field}>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
            {DATE_PRESETS.map(({ key, label }) => {
              const isActive = preset === key
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handlePresetClick(key)}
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
          </div>
        </div>

        <div className={ui.row2}>
          <DateInput label="Tanggal Mulai" value={startDate} onChange={handleStartChange} />
          <DateInput label="Tanggal Selesai" value={endDate} onChange={handleEndChange} />
        </div>
      </div>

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
