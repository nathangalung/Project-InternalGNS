import type { ReactNode } from "react"
import StatusBadge from "@/components/shared/StatusBadge"
import { BADGE_ACTIVE, BADGE_INACTIVE } from "@/lib/status"
import { ui } from "@/lib/ui"

type RecordHeaderProps = {
  name: string
  isActive: boolean
  // Logo or photo
  media?: ReactNode
  // Line under the name
  meta?: ReactNode
  action?: ReactNode
}

// Master record name and stored status.
export default function RecordHeader({ name, isActive, media, meta, action }: RecordHeaderProps) {
  const badge = isActive ? BADGE_ACTIVE : BADGE_INACTIVE
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-4">
        {media}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className={ui.detailTitle}>{name}</h1>
            <StatusBadge bg={badge.bg} color={badge.color}>
              {badge.label}
            </StatusBadge>
          </div>
          {meta}
        </div>
      </div>
      {action}
    </div>
  )
}
