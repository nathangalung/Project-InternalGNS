import { describe, expect, it } from "vitest"
import type { DiscountStep } from "@/types/api"
import {
  discountButtonLabel,
  discountLabel,
  filedLines,
  fromApiSteps,
  linesTotal,
  MAX_DISCOUNT_STEPS,
  normalizeSteps,
  previewLines,
  STEP_NOMINAL_INVALID,
  STEP_PCT_INVALID,
  stepLabel,
  stepValueError,
  toApiSteps,
} from "./discount"

describe("stepValueError", () => {
  it.each([
    ["pct", "5", null],
    ["pct", "100", null],
    ["pct", "2.55", null],
    ["pct", "0", STEP_PCT_INVALID],
    ["pct", "100.01", STEP_PCT_INVALID],
    ["pct", "5.555", STEP_PCT_INVALID],
    ["pct", "abc", STEP_PCT_INVALID],
    ["nominal", "0.01", null],
    ["nominal", "1000000", null],
    ["nominal", "0", STEP_NOMINAL_INVALID],
    ["nominal", "-1", STEP_NOMINAL_INVALID],
    ["nominal", "0.001", STEP_NOMINAL_INVALID],
    ["nominal", "", STEP_NOMINAL_INVALID],
  ] as const)("%s %s", (kind, text, want) => {
    expect(stepValueError(kind, text)).toBe(want)
  })
})

describe("normalizeSteps", () => {
  it("keeps no discount and a single percent in percent mode", () => {
    expect(normalizeSteps([])).toEqual({ discountPct: 0, discountSteps: null })
    expect(normalizeSteps([{ kind: "pct", value: 2.5 }])).toEqual({
      discountPct: 2.5,
      discountSteps: null,
    })
  })

  it("keeps a nominal or a stack as steps", () => {
    const nominalStep = [{ kind: "nominal" as const, value: 1000 }]
    expect(normalizeSteps(nominalStep)).toEqual({ discountPct: 0, discountSteps: nominalStep })
    const mixedSteps = [
      { kind: "pct" as const, value: 5 },
      { kind: "pct" as const, value: 5 },
    ]
    expect(normalizeSteps(mixedSteps)).toEqual({ discountPct: 0, discountSteps: mixedSteps })
  })
})

describe("API steps", () => {
  it("round trips the values", () => {
    expect(toApiSteps(null)).toBeUndefined()
    expect(toApiSteps([{ kind: "nominal", value: 1000.5 }])).toEqual([
      { kind: "nominal", value: "1000.5" },
    ])
    expect(fromApiSteps(undefined)).toBeNull()
    expect(fromApiSteps([{ kind: "pct", value: "5.00", amount: "50.00" }])).toEqual([
      { kind: "pct", value: 5 },
    ])
  })
})

describe("discount rows", () => {
  it("labels a percent and a nominal step", () => {
    expect(stepLabel({ kind: "pct", value: 2.5 })).toBe("Diskon Produk 2,5%")
    expect(stepLabel({ kind: "nominal", value: 1000 })).toBe("Diskon Produk")
  })

  it("previews 5% then 5% compounding", () => {
    const lines = previewLines(
      [
        { kind: "pct", value: 5 },
        { kind: "pct", value: 5 },
      ],
      100000,
    )
    expect(lines).toEqual([
      { label: "Diskon Produk 5%", amount: 5000 },
      { label: "Diskon Produk 5%", amount: 4750 },
    ])
    expect(linesTotal(lines)).toBe(9750)
  })

  it("reads filed steps and a stored single percent", () => {
    expect(
      filedLines(0, 3000000, [
        { kind: "pct", value: "10.00", amount: "2000000.00" },
        { kind: "nominal", value: "1000000.00", amount: "1000000.00" },
      ]),
    ).toEqual([
      { label: "Diskon Produk 10%", amount: 2000000 },
      { label: "Diskon Produk", amount: 1000000 },
    ])
    expect(filedLines(5, 2500, undefined)).toEqual([{ label: "Diskon Produk 5%", amount: 2500 }])
    expect(filedLines(undefined, 2500, undefined)).toEqual([
      { label: "Diskon Produk", amount: 2500 },
    ])
    expect(filedLines(5, 0, undefined)).toEqual([])
  })
})

describe("discountButtonLabel", () => {
  it.each([
    [0, [{ kind: "nominal" as const, value: 25000 }], "Diskon (Rp25.000)"],
    [
      0,
      [
        { kind: "pct" as const, value: 5 },
        { kind: "nominal" as const, value: 1 },
      ],
      "Diskon (2 Tahap)",
    ],
    [5, null, "Diskon (5%)"],
    [0, null, "Tambah Diskon"],
  ])("pct %s steps %j", (pct, steps, want) => {
    expect(discountButtonLabel(pct, steps)).toBe(want)
  })
})

type StepCase = {
  name: string
  gross: string
  steps: DiscountStep[]
  amounts?: string[]
  total?: string
  refused?: string
}

// The API's stacked discount table.
const tables = import.meta.glob<{ cases: StepCase[] }>(
  "../../../../api/internal/shared/validate/testdata/discount_steps.json",
  { eager: true, import: "default" },
)
const table = Object.values(tables)[0]

// First refusal, named as API.
function refusal(c: StepCase): string | null {
  if (c.steps.length === 0 || c.steps.length > MAX_DISCOUNT_STEPS) return "discountSteps"
  for (const [i, s] of c.steps.entries()) {
    if (s.kind !== "pct" && s.kind !== "nominal") return `discountSteps[${i}].kind`
    if (stepValueError(s.kind, s.value)) return `discountSteps[${i}].value`
  }
  const steps = c.steps.map((s) => ({ kind: s.kind, value: Number(s.value) }))
  const total = linesTotal(previewLines(steps, Number(c.gross)))
  return Math.round(total * 100) > Math.round(Number(c.gross) * 100) ? "discountSteps" : null
}

describe("shared discount steps table", () => {
  it("is found", () => {
    expect(Object.keys(tables)).toHaveLength(1)
  })

  it.each(table.cases)("$name", (c) => {
    expect(refusal(c)).toBe(c.refused ?? null)
    if (c.refused) return
    const lines = previewLines(
      c.steps.map((s) => ({ kind: s.kind, value: Number(s.value) })),
      Number(c.gross),
    )
    expect(lines.map((l) => l.amount)).toEqual(c.amounts?.map(Number))
    expect(linesTotal(lines)).toBe(Number(c.total))
  })
})

describe("discountLabel", () => {
  it.each<[string, number | undefined, string]>([
    ["whole percent", 5, "Diskon Produk 5%"],
    ["decimal comma", 2.5, "Diskon Produk 2,5%"],
    ["no percent known", 0, "Diskon Produk"],
    ["percent omitted", undefined, "Diskon Produk"],
  ])("%s", (_name, pct, want) => {
    expect(discountLabel(pct)).toBe(want)
  })
})
