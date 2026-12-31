import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ui } from "@/lib/ui"
import type { PoTransition } from "@/types/api"
import type { PoStatus } from "../types"
import { PO_LABEL, PO_STATUS_CONFIG } from "./helpers"

type StatusBarProps = {
  // Saved status
  status: PoStatus
  // Pending choice, null keeps the saved one
  selected: PoTransition | null
  transitions: PoTransition[]
  saving: boolean
  onSelect: (t: PoTransition | null) => void
  onSave: () => void
  // Delivered PO, owner only
  onCancelDelivered?: () => void
}

function optionLabel(active: boolean): string {
  return active
    ? "text-caption font-semibold text-primary-700"
    : "text-caption font-normal text-[#4A4455]"
}

// What the reader can do here.
export function statusHint(status: PoStatus, hasMoves: boolean, cancels = true): string {
  if (status === "DELIVERED" || status === "CANCELLED") {
    return "Status ini sudah final dan tidak dapat diubah."
  }
  if (!hasMoves) return "Status PO ini hanya dapat dilihat."
  if (status === "PENDING") {
    return "Status berubah menjadi PO Diunggah setelah berkas PO diunggah."
  }
  // A numbered delivery note blocks it.
  if (!cancels) {
    return "Surat jalan sudah terbit, jadi hanya Super Admin yang dapat membatalkan PO ini."
  }
  return "Ubah status PO sesuai dengan kondisi aktual."
}

// Offers only moves the server allows.
export default function StatusBar({
  status,
  selected,
  transitions,
  saving,
  onSelect,
  onSave,
  onCancelDelivered,
}: StatusBarProps) {
  const shown = selected?.to ?? status
  const badge = PO_STATUS_CONFIG[shown]
  // Terminal status or no role moves.
  const locked = transitions.length === 0
  return (
    <div className={ui.statusBar}>
      <div>
        <div className="text-sm font-bold text-dark-900">Status Purchase Order</div>
        <div className="mt-0.5 text-caption text-[#4A4455]">
          {onCancelDelivered
            ? "PO sudah dikirim. Kalau klien membatalkan, siapkan berita acaranya dulu."
            : statusHint(
                status,
                !locked,
                transitions.some((t) => t.to === "CANCELLED"),
              )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-3 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
        <DropdownMenu>
          <DropdownMenuTrigger
            className={`${ui.statusTrigger} whitespace-nowrap${locked ? " cursor-default" : ""}`}
            style={{ background: badge.bg, color: badge.color }}
            disabled={locked}
          >
            {selected?.label ?? PO_LABEL[status]}
            {!locked && (
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuRadioGroup value={selected?.to ?? status}>
              <DropdownMenuRadioItem value={status} onClick={() => onSelect(null)}>
                <span className={optionLabel(selected === null)}>{PO_LABEL[status]}</span>
              </DropdownMenuRadioItem>
              {transitions.map((t) => (
                <DropdownMenuRadioItem key={t.to} value={t.to} onClick={() => onSelect(t)}>
                  <span className={optionLabel(selected?.to === t.to)}>{t.label}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {onCancelDelivered && (
          <button type="button" className={ui.btnOutline} onClick={onCancelDelivered}>
            Batalkan PO
          </button>
        )}
        {!locked && (
          <button
            type="button"
            className={ui.btnPrimary}
            onClick={onSave}
            disabled={saving || selected === null}
          >
            {saving ? "Menyimpan..." : "Simpan Data"}
          </button>
        )}
      </div>
    </div>
  )
}
