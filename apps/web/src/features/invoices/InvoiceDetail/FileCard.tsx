import { ui } from "@/lib/ui"

type FileCardProps = {
  fileName?: string
  // Absent for payment-only roles.
  onUpload?: () => void
  onView: () => void
}

// Payment proof is stored separately.
export default function FileCard({ fileName, onUpload, onView }: FileCardProps) {
  // Nothing to open or add.
  if (!fileName && !onUpload) return null

  return (
    <section
      aria-labelledby="invoice-file-title"
      className={`${ui.panel} flex flex-wrap items-center justify-between gap-x-6 gap-y-4`}
    >
      <div className="min-w-0 flex-[1_1_16rem]">
        <h2 id="invoice-file-title" className={ui.sectionTitle}>
          Lampiran Invoice
        </h2>
        <p
          className={`m-0 mt-1 text-sm [overflow-wrap:anywhere] ${
            fileName ? "text-dark-900" : "text-dark-600"
          }`}
        >
          {fileName || "Belum ada lampiran yang diunggah"}
        </p>
      </div>
      <div className="flex flex-wrap gap-2.5 max-sm:w-full max-sm:*:flex-1">
        {fileName && (
          <button type="button" onClick={onView} className={ui.btnOutline}>
            Lihat Berkas
          </button>
        )}
        {onUpload && (
          <button type="button" onClick={onUpload} className={ui.btnOutline}>
            {fileName ? "Ganti Berkas" : "Unggah Berkas"}
          </button>
        )}
      </div>
    </section>
  )
}
