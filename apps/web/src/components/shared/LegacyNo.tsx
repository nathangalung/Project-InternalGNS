// Re-imported document's first number, muted.
export default function LegacyNo({ value }: { value?: string }) {
  if (!value) return null
  return (
    <span className="text-sm font-normal text-dark-500 [overflow-wrap:anywhere]">
      No. lama: {value}
    </span>
  )
}
