import { useId, useState } from "react"
import LoadError from "@/components/shared/LoadError"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import SearchCombobox, { messageCls } from "@/components/shared/SearchCombobox"
import { useClientPicker } from "@/features/quotations/useClientPicker"
import { todayInJakarta } from "@/lib/date-range"
import { errorMessage } from "@/lib/errors"
import { formErrors } from "@/lib/form-errors"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import Field, { errorProps } from "./Field"
import {
  type Bill,
  OPENING_FORM,
  type OpeningErrors,
  type OpeningForm,
  openingErrors,
  openingInput,
} from "./helpers"
import { useCreateOpening, useDeleteOpening } from "./hooks"
import SaveFooter from "./SaveFooter"

const FIELDS = ["clientId", "invoiceNo", "invoiceDate", "dueDate", "total"] as const

// Catat Invoice Lama, only what is billed.
export function OpeningModal({ onClose }: { onClose: () => void }) {
  const id = useId()
  const [today] = useState(todayInJakarta)
  const [form, setForm] = useState<OpeningForm>(OPENING_FORM)
  const [errors, setErrors] = useState<OpeningErrors>({})
  const [banner, setBanner] = useState<string | null>(null)
  const save = useCreateOpening()
  const picker = useClientPicker(form.clientId)

  function set<K extends keyof OpeningForm>(key: K, value: OpeningForm[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
  }

  async function submit() {
    const found = openingErrors(form, today)
    setErrors(found)
    setBanner(null)
    if (Object.keys(found).length > 0) return
    try {
      await save.mutateAsync(openingInput(form))
      toast.success("Invoice lama dicatat.")
      onClose()
    } catch (err) {
      const split = formErrors(err, FIELDS, "Gagal mencatat invoice lama.")
      setErrors(split.fields)
      setBanner(split.banner)
    }
  }

  return (
    <Modal
      title="Catat Invoice Lama"
      onClose={() => !save.isPending && onClose()}
      footer={
        <SaveFooter
          banner={banner}
          pending={save.isPending}
          onCancel={onClose}
          onSave={() => void submit()}
        />
      }
    >
      <p className="m-0 pb-4 text-sm leading-6 text-[#4A4455]">
        Untuk invoice yang belum lunas dan belum tercatat di sistem. Tagihannya masuk Piutang dan
        pengingat pembayaran. Pendapatan, Rekap Pajak dan Coretax tidak berubah.
      </p>
      <div className={ui.modalSection}>
        <Field id={`${id}-client`} label="Klien" required error={errors.clientId}>
          <SearchCombobox
            items={picker.filteredClients}
            value={picker.currentClient ?? null}
            onValueChange={(c) => set("clientId", c?.id ?? "")}
            query={picker.search}
            onQueryChange={picker.changeSearch}
            itemKey={(c) => c.id}
            itemToString={(c) => c.name}
            inputId={`${id}-client`}
            placeholder="Cari klien..."
            aria-invalid={errors.clientId ? true : undefined}
            aria-describedby={errors.clientId ? `${id}-client-error` : undefined}
            clearLabel="Bersihkan klien"
            inputClassName={`${ui.fieldInput} pr-9! font-sans`}
            empty={<div className={messageCls}>Tidak ada hasil</div>}
          />
        </Field>
        {picker.clientsFailure && (
          <LoadError message="Gagal memuat klien." {...picker.clientsFailure} />
        )}
      </div>
      <div className={`${ui.modalSection} ${ui.row2}`}>
        <Field id={`${id}-no`} label="No. Invoice" required error={errors.invoiceNo}>
          <input
            {...errorProps(`${id}-no`, errors.invoiceNo)}
            className={`${ui.fieldInput} font-sans`}
            maxLength={50}
            value={form.invoiceNo}
            onChange={(e) => set("invoiceNo", e.target.value)}
          />
        </Field>
        <Field
          id={`${id}-total`}
          label="Total Tagihan"
          required
          hint="Sesuai invoice, sudah termasuk PPN."
          error={errors.total}
        >
          <div className={ui.prefixWrap}>
            <span className={ui.prefixLabel}>Rp</span>
            <MoneyInput
              {...errorProps(`${id}-total`, errors.total)}
              className={ui.prefixInput}
              placeholder="0"
              value={form.total}
              onValueChange={(v) => set("total", v)}
            />
          </div>
        </Field>
      </div>
      <div className={`${ui.modalSection} ${ui.row2}`}>
        <Field id={`${id}-date`} label="Tanggal Invoice" required error={errors.invoiceDate}>
          <input
            {...errorProps(`${id}-date`, errors.invoiceDate)}
            type="date"
            className={`${ui.fieldInput} font-sans`}
            max={today}
            value={form.invoiceDate}
            onChange={(e) => set("invoiceDate", e.target.value)}
          />
        </Field>
        <Field
          id={`${id}-due`}
          label="Jatuh Tempo"
          hint="Kalau kosong, 30 hari setelah tanggal invoice."
          error={errors.dueDate}
        >
          <input
            {...errorProps(`${id}-due`, errors.dueDate)}
            type="date"
            className={`${ui.fieldInput} font-sans`}
            min={form.invoiceDate || undefined}
            value={form.dueDate}
            onChange={(e) => set("dueDate", e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  )
}

// Removes a bill typed by mistake.
export function DeleteOpeningModal({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const remove = useDeleteOpening()
  const [error, setError] = useState<string | null>(null)

  async function confirm() {
    setError(null)
    try {
      await remove.mutateAsync(bill.id)
      toast.success("Invoice lama dihapus.")
      onClose()
    } catch (err) {
      setError(errorMessage(err, "Gagal menghapus invoice lama."))
    }
  }

  return (
    <Modal
      title="Hapus Invoice Lama?"
      onClose={() => !remove.isPending && onClose()}
      className="max-w-[min(480px,92vw)]!"
      footer={
        <>
          <button
            type="button"
            className={ui.modalCancel}
            onClick={onClose}
            disabled={remove.isPending}
          >
            Batal
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            onClick={() => void confirm()}
            disabled={remove.isPending}
          >
            {remove.isPending ? "Menghapus..." : "Hapus"}
          </button>
        </>
      }
    >
      <p className="m-0 pb-4 text-sm leading-6 text-[#4A4455]">
        <strong className="text-dark-900">{bill.no}</strong>, {bill.party}, dihapus dari Piutang.
        Penghapusan ini tidak dapat dibatalkan.
      </p>
      {error && (
        <p role="alert" className="m-0 pb-4 text-sm text-error">
          {error}
        </p>
      )}
    </Modal>
  )
}
