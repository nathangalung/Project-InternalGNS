// Team only, never on PDFs.
export default function InternalNote({ note }: { note?: string }) {
  if (!note) return null
  return (
    <p className="m-0 mt-1 whitespace-pre-line break-words rounded-[4px] bg-[#EFF6FF] px-2 py-1 text-xs font-medium text-[#1E40AF]">
      <span className="font-bold">Note Internal:</span> {note}
    </p>
  )
}
