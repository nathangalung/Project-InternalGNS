import { randomBytes } from "node:crypto"

// Unique tags, no DELETE for documents.

// Unique per call.
export function uniqueTag(): string {
  return `E2E-FA-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`
}
