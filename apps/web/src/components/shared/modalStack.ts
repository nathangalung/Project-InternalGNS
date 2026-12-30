// Only the topmost modal handles Escape.
const stack: symbol[] = []

export function pushModal(): symbol {
  const token = Symbol("modal")
  stack.push(token)
  return token
}

// Modals may unmount out of order.
export function popModal(token: symbol): void {
  const index = stack.lastIndexOf(token)
  if (index !== -1) stack.splice(index, 1)
}

export function isTopModal(token: symbol): boolean {
  return stack.length > 0 && stack[stack.length - 1] === token
}

// Test-only leak observation.
export function modalStackDepth(): number {
  return stack.length
}

// Escape and outside click: topmost only.
export type CloseDecision = "ignore" | "cancel" | "close"

export function closeDecision(
  open: boolean,
  reason: string,
  isTop: boolean,
  typed = false,
): CloseDecision {
  if (open) return "ignore"
  // A stray click never drops input.
  if (typed && reason === "outside-press") return "cancel"
  if (!isTop && (reason === "escape-key" || reason === "outside-press")) return "cancel"
  return "close"
}
