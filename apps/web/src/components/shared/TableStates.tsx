import type { ReactNode } from "react"

// Centred on what shows, not the table.
const stateText =
  "sticky left-0 w-[100cqw] px-4 py-10 text-center text-sm text-dark-500 [overflow-wrap:anywhere]"

// Loading placeholder row.
export function TableLoadingRow({ colSpan }: { colSpan: number }) {
  return (
    <tr>
      <td colSpan={colSpan} className="p-0">
        <div className={stateText}>Memuat data...</div>
      </td>
    </tr>
  )
}

// Empty-list placeholder row.
export function TableEmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="p-0">
        <div className={stateText}>{children}</div>
      </td>
    </tr>
  )
}
