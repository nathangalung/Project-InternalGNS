import { describe, expect, it } from "vitest"
import {
  deliveredEffect,
  isInvoiceFiled,
  nextGatedMove,
  PO_LABEL,
  PO_STATUS_BADGE,
  PO_STATUS_ORDER,
} from "./poStatus"

const css = Object.values(
  import.meta.glob<string>("/src/styles/tailwind.css", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0]

// The hex behind var(--name).
const hex = (value: string) =>
  css.match(new RegExp(`${value.slice(4, -1)}: (#[0-9a-f]{6})`))?.[1] ?? ""

// WCAG relative luminance of #RRGGBB.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe("PO status maps", () => {
  it.each(Object.entries(PO_STATUS_BADGE))("%s badge text is at least 4.5:1", (_, c) => {
    expect(contrast(hex(c.color), hex(c.bg))).toBeGreaterThanOrEqual(4.5)
  })

  it("labels every status in server order", () => {
    expect(PO_STATUS_ORDER).toEqual([
      "PENDING",
      "UPLOADED",
      "ON_PROGRESS",
      "DELIVERED",
      "CANCELLED",
    ])
    expect(PO_LABEL.CANCELLED).toBe("Dibatalkan")
  })
})

describe("isInvoiceFiled", () => {
  it.each([
    [undefined, false],
    ["draft", false],
    ["cancelled", false],
    ["sent", true],
    ["paid", true],
    ["overdue", true],
  ] as const)("%s -> %s", (status, filed) => {
    expect(isInvoiceFiled(status)).toBe(filed)
  })
})

describe("nextGatedMove", () => {
  const work = { to: "ON_PROGRESS", label: "Dalam Progres", requiresNote: false } as const
  const deliver = { to: "DELIVERED", label: "Dikirim", requiresNote: false } as const
  const cancel = { to: "CANCELLED", label: "Dibatalkan", requiresNote: true } as const

  it.each([
    ["uploaded starts work", "UPLOADED", [cancel, work], work],
    ["work delivers", "ON_PROGRESS", [work, deliver, cancel], deliver],
    ["no gated move offered", "ON_PROGRESS", [cancel], undefined],
    ["pending has none", "PENDING", [cancel], undefined],
    ["delivered has none", "DELIVERED", [], undefined],
  ] as const)("%s", (_name, status, transitions, want) => {
    expect(nextGatedMove(status, [...transitions])).toEqual(want)
  })

  it("reads missing transitions as none", () => {
    expect(nextGatedMove("UPLOADED", undefined)).toBeUndefined()
  })
})

describe("deliveredEffect", () => {
  const made = "Invoice langsung dibuat dari data PO ini."

  it("says when the shipping stays off the invoice", () => {
    expect(deliveredEffect([{ unitPrice: 5000 }], 150_000)).toBe(
      `${made} Biaya pengiriman Rp150.000 tidak ikut ditagih di invoice itu.`,
    )
    expect(deliveredEffect([{ unitPrice: 5000 }], 0)).toBe(made)
    // Shipping alone is billed.
    expect(deliveredEffect([], 150_000)).toBe(made)
  })
})
