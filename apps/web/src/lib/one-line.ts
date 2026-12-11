// Line breaks become single spaces.
export function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, " ").trim()
}

// Unedited text keeps its lines.
export function keepLines(edited: string, stored: string | undefined): string {
  return stored !== undefined && edited.trim() === oneLine(stored) ? stored : edited
}

// Types with text selection.
const SINGLE_LINE = new Set(["text", "search", "tel", "url"])

// Browsers glue pasted lines.
export function pasteOneLine(e: ClipboardEvent): void {
  const el = e.target
  if (!(el instanceof HTMLInputElement) || !SINGLE_LINE.has(el.type)) return
  const text = e.clipboardData?.getData("text/plain") ?? ""
  if (!/[\r\n]/.test(text)) return
  e.preventDefault()
  // Selection is never null here.
  el.setRangeText(oneLine(text), Number(el.selectionStart), Number(el.selectionEnd), "end")
  // React reads the input event.
  el.dispatchEvent(new Event("input", { bubbles: true }))
}
