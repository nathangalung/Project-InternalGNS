import { useId, useState } from "react"
import LoadError from "@/components/shared/LoadError"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import { todayInJakarta } from "@/lib/date-range"
import { isVersionConflict } from "@/lib/errors"
import { focusInvalid } from "@/lib/focus-invalid"
import { formErrors } from "@/lib/form-errors"
import { formatRupiah } from "@/lib/format"
import { toast } from "@/lib/toast"
import { linkAction, ui } from "@/lib/ui"
import type { BankAccountRow } from "@/types/api"
import {
  type AccountErrors,
  type AccountForm,
  accountErrors,
  accountForm,
  accountInput,
} from "./accountForm"
import Field, { errorProps } from "./Field"
import { useAccounts, useSaveAccount } from "./hooks"
import SaveFooter from "./SaveFooter"

const FIELDS = ["name", "accountNo", "openingBalance", "openingDate", "isActive"] as const

// Saldo per account, heads only.
export default function Accounts() {
  const { data, isError, isFetching, refetch } = useAccounts()
  const [editing, setEditing] = useState<BankAccountRow | "new" | null>(null)
  return (
    <section className="flex flex-col gap-3" aria-label="Rekening">
      <div className="flex flex-wrap items-baseline gap-4">
        <h2 className={ui.sectionTitle}>Saldo Rekening</h2>
        <button type="button" className={linkAction} onClick={() => setEditing("new")}>
          Tambah Rekening
        </button>
      </div>
      {isError && (
        <LoadError
          message="Gagal memuat rekening."
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      )}
      <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]">
        {(data ?? []).map((a) => (
          <li key={a.id} className="rounded-lg border border-dark-200 bg-white px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 text-[13px] font-medium text-dark-600 [overflow-wrap:anywhere]">
                {a.name}
                {a.accountNo && `, ${a.accountNo}`}
                {!a.isActive && " (Nonaktif)"}
              </span>
              <button
                type="button"
                className={linkAction}
                aria-label={`Ubah rekening ${a.name}`}
                onClick={() => setEditing(a)}
              >
                Ubah
              </button>
            </div>
            <span className="text-xl font-semibold tabular-nums text-dark-900 [overflow-wrap:anywhere]">
              {formatRupiah(a.balance)}
            </span>
          </li>
        ))}
      </ul>
      {editing && (
        <AccountModal
          row={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  )
}

function AccountModal({ row, onClose }: { row?: BankAccountRow; onClose: () => void }) {
  const id = useId()
  const [form, setForm] = useState<AccountForm>(() => accountForm(row, todayInJakarta()))
  const [errors, setErrors] = useState<AccountErrors>({})
  const [banner, setBanner] = useState<string | null>(null)
  const save = useSaveAccount()

  function set<K extends keyof AccountForm>(key: K, value: AccountForm[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
  }

  async function submit() {
    const found = accountErrors(form)
    setErrors(found)
    setBanner(null)
    if (Object.keys(found).length > 0) return focusInvalid()
    try {
      await save.mutateAsync({
        id: row?.id,
        rowVersion: row?.rowVersion,
        input: accountInput(form),
      })
      toast.success("Rekening disimpan.")
      onClose()
    } catch (err) {
      if (isVersionConflict(err)) {
        return setBanner("Rekening ini baru saja berubah. Tutup lalu buka lagi.")
      }
      const split = formErrors(err, FIELDS, "Gagal menyimpan rekening.")
      setErrors(split.fields)
      setBanner(split.banner)
      if (Object.keys(split.fields).length > 0) focusInvalid()
    }
  }

  return (
    <Modal
      title={row ? "Ubah Rekening" : "Tambah Rekening"}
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
      <div className={`${ui.modalSection} ${ui.row2}`}>
        <Field id={`${id}-name`} label="Nama Rekening" required error={errors.name}>
          <input
            {...errorProps(`${id}-name`, errors.name)}
            className={`${ui.fieldInput} font-sans`}
            maxLength={60}
            placeholder="Contoh: BCA Operasional atau Kas Kecil"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
          />
        </Field>
        <Field id={`${id}-no`} label="Nomor Rekening" error={errors.accountNo}>
          <input
            {...errorProps(`${id}-no`, errors.accountNo)}
            className={`${ui.fieldInput} font-sans`}
            maxLength={40}
            value={form.accountNo}
            onChange={(e) => set("accountNo", e.target.value)}
          />
        </Field>
      </div>
      <div className={`${ui.modalSection} ${ui.row2}`}>
        <Field id={`${id}-opening`} label="Saldo Awal" error={errors.openingBalance}>
          <div className={ui.prefixWrap}>
            <span className={ui.prefixLabel}>Rp</span>
            <MoneyInput
              {...errorProps(`${id}-opening`, errors.openingBalance)}
              className={ui.prefixInput}
              placeholder="0"
              value={form.openingBalance}
              onValueChange={(v) => set("openingBalance", v)}
            />
          </div>
        </Field>
        <Field
          id={`${id}-date`}
          label="Tanggal Saldo Awal"
          required
          hint="Catatan sebelum tanggal ini tidak ikut dihitung ke saldo."
          error={errors.openingDate}
        >
          <input
            {...errorProps(`${id}-date`, errors.openingDate)}
            type="date"
            className={`${ui.fieldInput} font-sans`}
            value={form.openingDate}
            onChange={(e) => set("openingDate", e.target.value)}
          />
        </Field>
      </div>
      {row && (
        <div className={ui.modalSection}>
          <label className="inline-flex items-center gap-2 text-sm text-dark-900">
            <input
              type="checkbox"
              className={`h-4 w-4 ${ui.focusRing}`}
              checked={form.isActive}
              aria-describedby={errors.isActive ? `${id}-active-error` : undefined}
              onChange={(e) => set("isActive", e.target.checked)}
            />
            Rekening Aktif
          </label>
          {errors.isActive && (
            <p id={`${id}-active-error`} className={ui.fieldError}>
              {errors.isActive}
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}
