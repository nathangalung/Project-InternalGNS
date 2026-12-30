import type { PurchaseRow } from "@/types/api"
import { missingNota } from "./helpers"

// The file is still to upload.
export default function NoNotaBadge({
  p,
}: {
  p: Pick<PurchaseRow, "status" | "receiptObjectKey">
}) {
  if (!missingNota(p)) return null
  return (
    <span className="inline-block w-fit whitespace-nowrap rounded-[4px] bg-[#FEF3C7] px-1.5 py-0.5 text-[11px] font-semibold text-[#92400E]">
      Belum Ada Nota
    </span>
  )
}
