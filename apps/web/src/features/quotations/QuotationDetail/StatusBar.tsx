import { type ReactNode, useRef } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Status } from "@/features/quotations/types"
import { ui } from "@/lib/ui"
import type { QuotationTransition } from "@/types/api"
import { quotationBadge } from "../status"

type StatusBarProps = {
  status: Status
  hint: ReactNode
  // Menu moves, cancel excluded
  moves: QuotationTransition[]
  cancel?: QuotationTransition
  canRevise: boolean
  onPick: (t: QuotationTransition) => void
  onRevise: () => void
}

// Outline shape, red tone.
const cancelBtn = `inline-flex items-center justify-center gap-2 rounded-md border border-error/30 bg-white min-h-10 px-4 py-2 text-sm font-semibold text-error transition hover:bg-red-50 ${ui.focusRing}`

// Dialog opens after menu returns focus.
export default function StatusBar({
  status,
  hint,
  moves,
  cancel,
  canRevise,
  onPick,
  onRevise,
}: StatusBarProps) {
  const badge = quotationBadge[status]
  const hasMoves = moves.length > 0
  const picked = useRef<QuotationTransition | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  // Refocus badge, then open dialog.
  const onOpenChangeComplete = (open: boolean) => {
    const t = picked.current
    if (open || !t) return
    picked.current = null
    triggerRef.current?.focus()
    onPick(t)
  }

  return (
    <div className={ui.statusBar}>
      <div>
        <div className="text-sm font-semibold text-dark-900">Status Quotation</div>
        <div className="mt-0.5 text-[13px] text-dark-600">{hint}</div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-3 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
        <DropdownMenu onOpenChangeComplete={onOpenChangeComplete}>
          <DropdownMenuTrigger
            ref={triggerRef}
            className={`${ui.statusTrigger} border border-transparent${hasMoves ? "" : " cursor-default"}`}
            style={{ background: badge.bg, color: badge.color }}
            disabled={!hasMoves}
            aria-label={hasMoves ? `Status ${status}, ubah status` : `Status ${status}`}
          >
            {status}
            {hasMoves && (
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
            <DropdownMenuGroup>
              <DropdownMenuLabel>Ubah ke</DropdownMenuLabel>
              {moves.map((t) => (
                <DropdownMenuItem
                  key={t.to}
                  onClick={() => {
                    picked.current = t
                  }}
                >
                  <span className="text-sm text-dark-700">{t.label}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {canRevise && (
          <button type="button" className={ui.btnOutline} onClick={onRevise}>
            Buat Revisi
          </button>
        )}
        {cancel && (
          <button type="button" className={cancelBtn} onClick={() => onPick(cancel)}>
            Batalkan
          </button>
        )}
      </div>
    </div>
  )
}
