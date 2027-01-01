// Team only, never on PDFs.
export default function InternalNote({ note }: { note?: string }) {
  if (!note) return null
  return (
    <p className="mt-1 whitespace-pre-line break-words text-[13px] text-dark-700">
      <span className="font-semibold">Note Internal:</span> {note}
    </p>
  )
}
