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
import { PO_LABEL, PO_STATUS_BADGE } from "./poStatus"

type StatusBarProps = {
  // Saved status
  status: PoStatus
  // Pending choice, null keeps the saved status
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
    ? "text-[13px] font-semibold text-primary-700"
    : "text-[13px] font-normal text-dark-600"
}

// What the reader can do here.
export function statusHint(status: PoStatus, hasMoves: boolean, cancels = true): string | null {
  if (status === "DELIVERED") {
    return "PO sudah dikirim. Hanya Super Admin yang dapat membatalkannya."
  }
  if (status === "CANCELLED") return "Status ini sudah final dan tidak dapat diubah."
  if (!hasMoves) return null
  if (status === "PENDING") {
    return "Status berubah menjadi PO Diunggah setelah berkas PO diunggah."
  }
  // A numbered delivery note blocks it.
  if (!cancels) {
    return "Surat jalan sudah terbit, jadi hanya Super Admin yang dapat membatalkan PO ini."
  }
  return null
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
  const badge = PO_STATUS_BADGE[shown]
  // Terminal status or no role moves.
  const locked = transitions.length === 0
  const hint = onCancelDelivered
    ? "PO sudah dikirim. Kalau klien membatalkan, siapkan berita acaranya dulu."
    : statusHint(
        status,
        !locked,
        transitions.some((t) => t.to === "CANCELLED"),
      )
  return (
    <div className={ui.statusBar}>
      <div>
        <h2 className={ui.sectionTitle}>Status Purchase Order</h2>
        {hint && <p className="m-0 mt-1 text-sm text-dark-600">{hint}</p>}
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
