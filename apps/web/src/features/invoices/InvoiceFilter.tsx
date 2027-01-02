import { useId, useState } from "react"
import { DateRangeFields } from "@/components/shared/DateRangeField"
import FilterFooter from "@/components/shared/FilterFooter"
import Modal from "@/components/shared/Modal"
import { rangeError } from "@/lib/date-range"
import { totalError } from "@/lib/list-search"
import { chip, ui } from "@/lib/ui"
import type { InvoiceDisplayStatus } from "./types"
import { INVOICE_LABEL } from "./types"

export type InvoiceFilterValues = {
  createdStart: string
  createdEnd: string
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

const DEFAULTS: InvoiceFilterValues = {
  createdStart: "",
  createdEnd: "",
  dueStart: "",
  dueEnd: "",
  statuses: [],
  minTotal: "",
  maxTotal: "",
  awaiting: false,
}

// Dibatalkan is off by default.
const STATUS_OPTIONS: InvoiceDisplayStatus[] = ["DRAFT", "SENT", "PAID", "OVERDUE", "CANCELLED"]

export default function InvoiceFilter({ onClose, onApply, initialValues }: InvoiceFilterProps) {
  const [createdStart, setCreatedStart] = useState<string>(
    initialValues?.createdStart ?? DEFAULTS.createdStart,
  )
  const [createdEnd, setCreatedEnd] = useState<string>(
    initialValues?.createdEnd ?? DEFAULTS.createdEnd,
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
    createdStart !== DEFAULTS.createdStart ||
    createdEnd !== DEFAULTS.createdEnd ||
    dueStart !== DEFAULTS.dueStart ||
    dueEnd !== DEFAULTS.dueEnd ||
    activeStatuses.length > 0 ||
    minTotal !== DEFAULTS.minTotal ||
    maxTotal !== DEFAULTS.maxTotal ||
    awaiting

  const toggleStatus = (s: InvoiceDisplayStatus) =>
    setActiveStatuses((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))

  const handleReset = () => {
    setCreatedStart(DEFAULTS.createdStart)
    setCreatedEnd(DEFAULTS.createdEnd)
    setDueStart(DEFAULTS.dueStart)
    setDueEnd(DEFAULTS.dueEnd)
    setActiveStatuses([])
    setMinTotal(DEFAULTS.minTotal)
    setMaxTotal(DEFAULTS.maxTotal)
    setAwaiting(DEFAULTS.awaiting)
  }

  const handleApply = () => {
    onApply({
      createdStart,
      createdEnd,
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
      <DateRangeFields
        heading="Rentang Tanggal Invoice"
        start={createdStart}
        end={createdEnd}
        onChange={(start, end) => {
          setCreatedStart(start)
          setCreatedEnd(end)
        }}
      />

      <DateRangeFields
        heading="Rentang Tanggal Jatuh Tempo"
        start={dueStart}
        end={dueEnd}
        onChange={(start, end) => {
          setDueStart(start)
          setDueEnd(end)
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
