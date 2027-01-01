import { getCompanyInitials } from "@/features/clients/adapters"
import { logoBackground } from "@/lib/avatar"
import { formatDateTime } from "@/lib/format"
import type { LineAuthor } from "./types"

type AuthorMarksProps = {
  createdBy?: LineAuthor
  editedBy?: LineAuthor
  // Initials only, names on hover.
  compact?: boolean
}

function Mark({ verb, by, compact }: { verb: string; by: LineAuthor; compact: boolean }) {
  const text = `${verb} ${by.name}, ${formatDateTime(by.at)}`
  return (
    <span className="inline-flex items-center gap-1.5" title={text}>
      <span
        aria-hidden="true"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-caption font-semibold text-white"
        style={{ background: logoBackground(by.name) }}
      >
        {getCompanyInitials(by.name)}
      </span>
      <span className={compact ? "sr-only" : "text-[13px] text-dark-600"}>{text}</span>
    </span>
  )
}

// Who entered and changed it.
export default function AuthorMarks({ createdBy, editedBy, compact = false }: AuthorMarksProps) {
  if (!createdBy) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <Mark verb="Dimasukkan" by={createdBy} compact={compact} />
      {editedBy && <Mark verb="Diubah" by={editedBy} compact={compact} />}
    </div>
  )
}
