import { useId, useState } from "react"
import { IconCalendar } from "@/components/document/icons"
import { DATE_PRESETS, DateInput } from "@/components/shared/DateRangeField"
import FilterFooter from "@/components/shared/FilterFooter"
import Modal from "@/components/shared/Modal"
import { type DatePreset, presetRange, rangeError } from "@/lib/date-range"
import { totalError } from "@/lib/list-search"
import { chip, presetChip, ui } from "@/lib/ui"
import type { InvoiceDisplayStatus } from "./types"
import { INVOICE_LABEL } from "./types"

export type { DatePreset }

export type InvoiceFilterValues = {
  createdPreset: DatePreset
  createdStart: string
  createdEnd: string
  duePreset: DatePreset
  dueStart: string
  dueEnd: string
  statuses: InvoiceDisplayStatus[]
  minTotal: string
  maxTotal: string
  // Set from the Menunggu Pengganti card.
  awaiting: boolean
}

type InvoiceFilterProps = {
  onClose: () => void
  onApply: (filters: InvoiceFilterValues) => void
  initialValues?: InvoiceFilterValues
}

const seed = presetRange("last-30-days")
const DEFAULTS: InvoiceFilterValues = {
  createdPreset: "all",
  createdStart: seed.start,
  createdEnd: seed.end,
  duePreset: "all",
  dueStart: seed.start,
  dueEnd: seed.end,
  statuses: [],
  minTotal: "",
  maxTotal: "",
  awaiting: false,
}

// Dibatalkan is off by default.
const STATUS_OPTIONS: InvoiceDisplayStatus[] = ["DRAFT", "SENT", "PAID", "OVERDUE", "CANCELLED"]

type DateRangeBlockProps = {
  heading: string
  preset: DatePreset
  startDate: string
  endDate: string
  onChange: (next: { preset: DatePreset; startDate: string; endDate: string }) => void
}

function DateRangeBlock({ heading, preset, startDate, endDate, onChange }: DateRangeBlockProps) {
  function pick(p: DatePreset) {
    if (p === "custom") {
      onChange({ preset: "custom", startDate, endDate })
      return
    }
    const r = presetRange(p)
    onChange({ preset: p, startDate: r.start, endDate: r.end })
  }

  return (
    <div className={ui.modalSection}>
      <div className={ui.modalSectionHeading}>{heading}</div>
      <div className={ui.field}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
          {DATE_PRESETS.map(({ key, label }) => {
            const isActive = preset === key
            return (
              <button
                key={key}
                type="button"
                onClick={() => pick(key)}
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
        <DateInput
          label="Tanggal Mulai"
          value={startDate}
          onChange={(v) => onChange({ preset: "custom", startDate: v, endDate })}
        />
        <DateInput
          label="Tanggal Selesai"
          value={endDate}
          onChange={(v) => onChange({ preset: "custom", startDate, endDate: v })}
        />
      </div>
    </div>
  )
}

export default function InvoiceFilter({ onClose, onApply, initialValues }: InvoiceFilterProps) {
  const [createdPreset, setCreatedPreset] = useState<DatePreset>(
    initialValues?.createdPreset ?? DEFAULTS.createdPreset,
  )
  const [createdStart, setCreatedStart] = useState<string>(
    initialValues?.createdStart ?? DEFAULTS.createdStart,
  )
  const [createdEnd, setCreatedEnd] = useState<string>(
    initialValues?.createdEnd ?? DEFAULTS.createdEnd,
  )
  const [duePreset, setDuePreset] = useState<DatePreset>(
    initialValues?.duePreset ?? DEFAULTS.duePreset,
  )
  const [dueStart, setDueStart] = useState<string>(initialValues?.dueStart ?? DEFAULTS.dueStart)
  const [dueEnd, setDueEnd] = useState<string>(initialValues?.dueEnd ?? DEFAULTS.dueEnd)
  const [activeStatuses, setActiveStatuses] = useState<InvoiceDisplayStatus[]>(
    initialValues?.statuses ?? DEFAULTS.statuses,
  )
  const fieldId = useId()
  const [minTotal, setMinTotal] = useState(initialValues?.minTotal ?? DEFAULTS.minTotal)
  const [maxTotal, setMaxTotal] = useState(initialValues?.maxTotal ?? DEFAULTS.maxTotal)
  const [awaiting, setAwaiting] = useState(initialValues?.awaiting ?? DEFAULTS.awaiting)

  const dirty =
    createdPreset !== DEFAULTS.createdPreset ||
    createdStart !== DEFAULTS.createdStart ||
    createdEnd !== DEFAULTS.createdEnd ||
    duePreset !== DEFAULTS.duePreset ||
    dueStart !== DEFAULTS.dueStart ||
    dueEnd !== DEFAULTS.dueEnd ||
    activeStatuses.length > 0 ||
    minTotal !== DEFAULTS.minTotal ||
    maxTotal !== DEFAULTS.maxTotal ||
    awaiting

  const toggleStatus = (s: InvoiceDisplayStatus) =>
    setActiveStatuses((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))

  const handleReset = () => {
    setCreatedPreset(DEFAULTS.createdPreset)
    setCreatedStart(DEFAULTS.createdStart)
    setCreatedEnd(DEFAULTS.createdEnd)
    setDuePreset(DEFAULTS.duePreset)
    setDueStart(DEFAULTS.dueStart)
    setDueEnd(DEFAULTS.dueEnd)
    setActiveStatuses([])
    setMinTotal(DEFAULTS.minTotal)
    setMaxTotal(DEFAULTS.maxTotal)
    setAwaiting(DEFAULTS.awaiting)
  }

  const handleApply = () => {
    onApply({
      createdPreset,
      createdStart,
      createdEnd,
      duePreset,
      dueStart,
      dueEnd,
      statuses: activeStatuses,
      minTotal,
      maxTotal,
      // Picking a status leaves it.
      awaiting: awaiting && activeStatuses.length === 0,
    })
    onClose()
  }

  return (
    <Modal
      title="Filter Invoice"
      onClose={onClose}
      footer={
        <FilterFooter
          onReset={handleReset}
          canReset={dirty}
          onCancel={onClose}
          onApply={handleApply}
          error={
            rangeError(createdStart, createdEnd) ??
            rangeError(dueStart, dueEnd) ??
            totalError(minTotal, maxTotal)
          }
        />
      }
    >
      <DateRangeBlock
        heading="Rentang Tanggal Invoice"
        preset={createdPreset}
        startDate={createdStart}
        endDate={createdEnd}
        onChange={({ preset, startDate, endDate }) => {
          setCreatedPreset(preset)
          setCreatedStart(startDate)
          setCreatedEnd(endDate)
        }}
      />
      <DateRangeBlock
        heading="Rentang Tanggal Jatuh Tempo"
        preset={duePreset}
        startDate={dueStart}
        endDate={dueEnd}
        onChange={({ preset, startDate, endDate }) => {
          setDuePreset(preset)
          setDueStart(startDate)
          setDueEnd(endDate)
        }}
      />

      <div className={ui.modalSection}>
        <div className={ui.modalSectionHeading}>Rentang Total Tagihan</div>
        <div className={ui.row2}>
          {[
            { id: `${fieldId}-min`, label: "Min Total", value: minTotal, set: setMinTotal },
            { id: `${fieldId}-max`, label: "Max Total", value: maxTotal, set: setMaxTotal },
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

      <div className={ui.modalSection}>
        <div className={ui.modalSectionHeading}>Status Invoice</div>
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
            {STATUS_OPTIONS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => toggleStatus(value)}
                aria-pressed={activeStatuses.includes(value)}
                className={chip(activeStatuses.includes(value))}
              >
                {INVOICE_LABEL[value]}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}
