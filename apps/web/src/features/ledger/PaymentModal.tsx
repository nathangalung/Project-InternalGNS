import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import { useMe } from "@/features/auth/hooks"
import { todayInJakarta } from "@/lib/date-range"
import { isVersionConflict } from "@/lib/errors"
import { focusInvalid } from "@/lib/focus-invalid"
import { formErrors } from "@/lib/form-errors"
import { formatRupiah, toNum } from "@/lib/format"
import { needsPaymentProof } from "@/lib/rbac"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import AccountSelect from "./AccountSelect"
import type { Bill } from "./bills"
import Field, { errorProps } from "./Field"
import { usePay } from "./hooks"
import {
  leftAfter,
  type PaymentErrors,
  type PaymentForm,
  paymentErrors,
  paymentForm,
  withPph,
} from "./paymentForm"
import SaveFooter from "./SaveFooter"

const FIELDS = [
  "accountId",
  "entryDate",
  "amount",
  "pphAmount",
  "pphDocNo",
  "note",
  "proof",
] as const

const PROOF_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls"

const STALE_BILL =
  "Sisa tagihan sudah berubah. Tutup jendela ini dan cek daftar pembayarannya dulu, mungkin pembayaran ini sudah tercatat."

// Records a payment or refund.
export default function PaymentModal({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const id = useId()
  // A repeat stays refused.
  const [opened] = useState(bill.rowVersion)
  const [today] = useState(todayInJakarta)
  const [form, setForm] = useState<PaymentForm>(() => paymentForm(bill, today))
  const [proof, setProof] = useState<File>()
  const [errors, setErrors] = useState<PaymentErrors>({})
  const [banner, setBanner] = useState<string | null>(null)
  const pay = usePay()
  const isInvoice = bill.side === "receivables"
  const refund = toNum(bill.due) < 0
  const payment = isInvoice && !refund
  const proofRequired = needsPaymentProof(useMe().data?.role)
  const left = leftAfter(form, bill)

  function set<K extends keyof PaymentForm>(key: K, value: PaymentForm[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
  }

  async function submit() {
    const found = paymentErrors(form, bill, today, {
      required: isInvoice && proofRequired,
      file: proof,
    })
    setErrors(found)
    setBanner(null)
    if (Object.keys(found).length > 0) return focusInvalid()
    try {
      await pay.mutateAsync({ bill: { ...bill, rowVersion: opened }, form, proof })
      toast.success(
        refund
          ? "Uang kembali dicatat."
          : left === 0 && isInvoice
            ? "Pembayaran dicatat. Invoice lunas."
            : "Pembayaran dicatat.",
      )
      onClose()
    } catch (err) {
      if (isVersionConflict(err)) return setBanner(STALE_BILL)
      const split = formErrors(err, FIELDS, "Gagal mencatat pembayaran.")
      setErrors(split.fields)
      setBanner(split.banner)
      if (Object.keys(split.fields).length > 0) focusInvalid()
    }
  }

  return (
    <Modal
      title={refund ? "Catat Uang Kembali" : "Catat Pembayaran"}
      onClose={() => !pay.isPending && onClose()}
      footer={
        <SaveFooter
          banner={banner}
          pending={pay.isPending}
          onCancel={onClose}
          onSave={() => void submit()}
        />
      }
    >
      <p className="m-0 pb-4 text-sm leading-6 text-dark-600">
        <strong className="text-dark-900">{bill.no}</strong>, {bill.party}.{" "}
        {!refund
          ? "Sisa tagihan"
          : isInvoice
            ? "Harus dikembalikan ke klien"
            : "Harus dikembalikan vendor"}{" "}
        <strong className="text-dark-900">{formatRupiah(Math.abs(toNum(bill.due)))}</strong>.
      </p>

      <div className={`${ui.modalSection} ${ui.row2}`}>
        <Field id={`${id}-date`} label="Tanggal Pembayaran" required error={errors.entryDate}>
          <input
            {...errorProps(`${id}-date`, errors.entryDate)}
            type="date"
            className={`${ui.fieldInput} font-sans`}
            value={form.entryDate}
            max={today}
            onChange={(e) => set("entryDate", e.target.value)}
          />
        </Field>
        <Field
          id={`${id}-account`}
          label={isInvoice !== refund ? "Masuk ke Rekening" : "Dibayar dari Rekening"}
          required
          error={errors.accountId}
        >
          <AccountSelect
            id={`${id}-account`}
            value={form.accountId}
            date={form.entryDate}
            error={errors.accountId}
            onChange={(v) => set("accountId", v)}
          />
        </Field>
      </div>

      {payment && (
        <div className={`${ui.modalSection} ${ui.row2}`}>
          <Field
            id={`${id}-pph`}
            label="PPh Dipotong Klien"
            hint="Isi kalau klien memotong PPh, misalnya untuk jasa."
            error={errors.pphAmount}
          >
            <div className={ui.prefixWrap}>
              <span className={ui.prefixLabel}>Rp</span>
              <MoneyInput
                {...errorProps(`${id}-pph`, errors.pphAmount)}
                className={ui.prefixInput}
                placeholder="0"
                value={form.pphAmount}
                onValueChange={(v) => {
                  setForm((f) => withPph(f, bill, v))
                  setErrors((e) => ({ ...e, pphAmount: undefined, amount: undefined }))
                }}
              />
            </div>
          </Field>
          <Field id={`${id}-slip`} label="No. Bukti Potong" error={errors.pphDocNo}>
            <input
              {...errorProps(`${id}-slip`, errors.pphDocNo)}
              className={`${ui.fieldInput} font-sans`}
              maxLength={60}
              value={form.pphDocNo}
              onChange={(e) => set("pphDocNo", e.target.value)}
            />
          </Field>
        </div>
      )}

      <div className={ui.modalSection}>
        <div className="flex flex-col gap-2">
          <Field
            id={`${id}-amount`}
            label={payment ? "Uang yang Diterima" : "Jumlah"}
            required
            error={errors.amount}
          >
            <div className={ui.prefixWrap}>
              <span className={ui.prefixLabel}>Rp</span>
              <MoneyInput
                {...errorProps(`${id}-amount`, errors.amount)}
                className={ui.prefixInput}
                placeholder="0"
                value={form.amount}
                onValueChange={(v) => set("amount", v)}
              />
            </div>
          </Field>
          {left >= 0 && (
            <p role="status" className="m-0 text-[13px] text-dark-500">
              {left === 0
                ? refund
                  ? "Setelah ini semua uang sudah kembali."
                  : "Setelah ini lunas."
                : `Sisa setelah ini ${formatRupiah(left)}.`}
            </p>
          )}
        </div>
      </div>

      {isInvoice && (
        <div className={ui.modalSection}>
          <Field
            id={`${id}-proof`}
            label="Bukti Pembayaran"
            required={proofRequired}
            hint="PDF, gambar, atau Excel, paling besar 20 MB."
            error={errors.proof}
          >
            <input
              {...errorProps(`${id}-proof`, errors.proof)}
              type="file"
              accept={PROOF_ACCEPT}
              className={`${ui.fieldInput} font-sans`}
              onChange={(e) => {
                setProof(e.target.files?.[0])
                setErrors((er) => ({ ...er, proof: undefined }))
              }}
            />
          </Field>
        </div>
      )}

      <div className={ui.modalSection}>
        <Field id={`${id}-note`} label="Keterangan" error={errors.note}>
          <input
            {...errorProps(`${id}-note`, errors.note)}
            className={`${ui.fieldInput} font-sans`}
            maxLength={500}
            placeholder={refund ? undefined : "Contoh: DP 50%"}
            value={form.note}
            onChange={(e) => set("note", e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  )
}
