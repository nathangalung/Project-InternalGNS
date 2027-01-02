import { toNum } from "@/lib/format"
import { moneyFromStored } from "@/lib/money-input"
import type { PurchaseReturnRow, ReturnNoteInput } from "@/types/api"
import { toSen } from "./bills"

export type ReturnNoteForm = { ppnAmount: string; noteNo: string; noteDate: string }

export type ReturnNoteErrors = Partial<Record<keyof ReturnNoteForm, string>>

// Starts at the returned goods' PPN.
export function returnNoteForm(r: PurchaseReturnRow): ReturnNoteForm {
  const ppn = r.ppnAmount ?? r.suggestedPpn
  return {
    ppnAmount: toNum(ppn) > 0 ? moneyFromStored(ppn) : "",
    noteNo: r.noteNo ?? "",
    noteDate: r.noteDate ?? "",
  }
}

// Mirrors fn_purchase_set_return_note.
export function returnNoteErrors(
  form: ReturnNoteForm,
  today: string,
  taxInvoiceDate?: string,
): ReturnNoteErrors {
  const hasNo = form.noteNo.trim() !== ""
  if (hasNo !== (form.noteDate !== "")) {
    return { noteNo: "Isi nomor dan tanggal nota retur, atau kosongkan keduanya." }
  }
  if (!hasNo) return {}
  if (form.noteDate > today) {
    return { noteDate: "Tanggal nota retur tidak boleh setelah hari ini." }
  }
  if (taxInvoiceDate && form.noteDate < taxInvoiceDate) {
    return { noteDate: "Tanggal nota retur tidak boleh sebelum tanggal faktur pajaknya." }
  }
  if (toSen(form.ppnAmount) === 0) return { ppnAmount: "Isi PPN sesuai nota returnya." }
  return {}
}

export function returnNoteInput(form: ReturnNoteForm): ReturnNoteInput {
  return {
    ppnAmount: form.ppnAmount || "0",
    noteNo: form.noteNo.trim() || undefined,
    noteDate: form.noteDate || undefined,
  }
}
