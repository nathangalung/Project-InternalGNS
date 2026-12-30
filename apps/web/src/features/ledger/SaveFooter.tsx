import { ui } from "@/lib/ui"

// Batal, Simpan and a refusal.
export default function SaveFooter({
  banner,
  pending,
  label = "Simpan",
  onCancel,
  onSave,
}: {
  banner: string | null
  pending: boolean
  label?: string
  onCancel: () => void
  onSave: () => void
}) {
  return (
    <>
      {banner && (
        <span role="alert" className="flex-1 text-[12px] text-error">
          {banner}
        </span>
      )}
      <div className="flex gap-4 max-sm:w-full max-sm:*:flex-1 max-sm:*:px-4">
        <button type="button" className={ui.modalCancel} onClick={onCancel} disabled={pending}>
          Batal
        </button>
        <button type="button" className={ui.modalSubmit} onClick={onSave} disabled={pending}>
          {pending ? "Menyimpan..." : label}
        </button>
      </div>
    </>
  )
}
