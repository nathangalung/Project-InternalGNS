import { useState } from "react"
import { mergeTypedFields } from "@/lib/record-form"

// Edits a stored record, others' changes kept.
export function useRecordForm<T extends Record<string, unknown>>(stored: T) {
  const [start, setStart] = useState(stored)
  const [form, setForm] = useState(stored)
  const live = JSON.stringify(stored)
  const [seen, setSeen] = useState(live)
  const dirty = JSON.stringify(form) !== JSON.stringify(start)
  // A clean form follows the record.
  if (live !== seen) {
    setSeen(live)
    if (!dirty) {
      setStart(stored)
      setForm(stored)
    }
  }
  return {
    form,
    dirty,
    set: (patch: Partial<T>) => setForm((f) => ({ ...f, ...patch })),
    merged: (now: T) => mergeTypedFields(start, form, now),
    // After a save, or Batal
    restart: (now: T) => {
      setStart(now)
      setForm(now)
    },
  }
}
