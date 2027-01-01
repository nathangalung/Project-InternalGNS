import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  applyDiscountSteps,
  computeTaxBreakdown,
  discountShares,
  formatAddress,
  formatDate,
  formatDateShort,
  formatDateTime,
  formatNumber,
  formatPercent,
  formatPhone,
  formatRupiah,
  formatRupiahAxis,
  lineNet,
  sumRupiah,
  toNum,
} from "./format"

describe("formatRupiah", () => {
  it.each<[string, string | number | null, string]>([
    ["whole amount", 1_500_000, "Rp1.500.000"],
    ["numeric string", "1500000.00", "Rp1.500.000"],
    ["a single sen digit pads to 2", "16155994.5", "Rp16.155.994,50"],
    ["both sen digits", "11425333.34", "Rp11.425.333,34"],
    ["third digit rounds", 10.005, "Rp10,01"],
    ["rounds to whole", 99.999, "Rp100"],
    ["an amount of 0 uses the fallback", 0, "Rp0"],
    ["null uses the fallback", null, "Rp0"],
  ])("%s", (_name, value, want) => {
    expect(formatRupiah(value)).toBe(want)
  })
})

describe("formatRupiahAxis", () => {
  it("returns the raw value below 1000", () => {
    expect(formatRupiahAxis(0)).toBe("Rp0")
    expect(formatRupiahAxis(750)).toBe("Rp750")
    expect(formatRupiahAxis(-7_600_000)).toBe("-Rp7,6Jt")
  })

  it("suffixes thousands with K", () => {
    expect(formatRupiahAxis(5_000)).toBe("Rp5K")
    expect(formatRupiahAxis(999_000)).toBe("Rp999K")
  })

  it("suffixes millions with Jt (juta)", () => {
    expect(formatRupiahAxis(1_000_000)).toBe("Rp1Jt")
    expect(formatRupiahAxis(250_000_000)).toBe("Rp250Jt")
  })

  it("suffixes billions with M (miliar)", () => {
    expect(formatRupiahAxis(1_000_000_000)).toBe("Rp1M")
    expect(formatRupiahAxis(12_000_000_000)).toBe("Rp12M")
  })

  it("keeps ticks increasing from Jt to M", () => {
    // Regression: 500M once read larger than 1B.
    expect(formatRupiahAxis(500_000_000)).toBe("Rp500Jt")
    expect(formatRupiahAxis(1_000_000_000)).toBe("Rp1M")
    expect(formatRupiahAxis(500_000_000)).not.toBe(formatRupiahAxis(1_000_000_000))
  })
})

describe("lineNet", () => {
  it.each<[string, number, number, number, number]>([
    ["no discount", 2, 1500, 0, 3000],
    ["rounds half away from 0", 1, 0.01, 50, 0.01],
    ["drops below half a sen", 3, 0.97, 2.5, 2.84],
    ["fractional qty, half a sen up", 1.5, 0.33, 0, 0.5],
    ["full discount", 4, 999.99, 100, 0],
    ["large amount stays exact", 1000, 123_456_789.99, 2.5, 120_370_370_240.25],
  ])("%s", (_name, qty, price, pct, want) => {
    expect(lineNet(qty, price, pct)).toBe(want)
  })
})

describe("sumRupiah", () => {
  it("adds in sen without float noise", () => {
    expect(sumRupiah([0.1, 0.2])).toBe(0.3)
    expect(sumRupiah([])).toBe(0)
  })
})

describe("computeTaxBreakdown", () => {
  it("rounds per line, as the server stores it", () => {
    // Mirrors Go TestQuotationTax_PerLine.
    const nets = [lineNet(1, 333.33, 2.5), lineNet(3, 0.97, 2.5), lineNet(7, 1234.57, 2.5), 100.01]
    expect(computeTaxBreakdown(nets)).toEqual({
      subtotal: 8853.79,
      otherTaxBase: 8115.98,
      ppnAmount: 973.91,
      grandTotal: 9827.7,
    })
  })

  it("charges no tax without PPN", () => {
    expect(computeTaxBreakdown([100.5, 20], false)).toEqual({
      subtotal: 120.5,
      otherTaxBase: 0,
      ppnAmount: 0,
      grandTotal: 120.5,
    })
  })

  it("taxes shipping as a line of its own", () => {
    expect(computeTaxBreakdown([1000, 200])).toEqual({
      subtotal: 1200,
      otherTaxBase: 1100,
      ppnAmount: 132,
      grandTotal: 1332,
    })
  })

  // Mirrors Go TestShippingPPN_HeaderToggles.
  it("charges untaxed shipping at face value", () => {
    expect(computeTaxBreakdown([120000], true, 50000)).toEqual({
      subtotal: 170000,
      otherTaxBase: 110000,
      ppnAmount: 13200,
      grandTotal: 183200,
    })
    expect(computeTaxBreakdown([120000], false, 50000).grandTotal).toBe(170000)
  })

  it("is 0 without lines", () => {
    expect(computeTaxBreakdown([])).toEqual({
      subtotal: 0,
      otherTaxBase: 0,
      ppnAmount: 0,
      grandTotal: 0,
    })
  })
})

describe("toNum", () => {
  it.each<[string, string | number | null | undefined, number]>([
    ["number", 12.5, 12.5],
    ["numeric string", "1500000.00", 1_500_000],
    ["null", null, 0],
    ["undefined", undefined, 0],
    ["empty string", "", 0],
    ["junk", "abc", 0],
    ["infinity", Number.POSITIVE_INFINITY, 0],
  ])("%s", (_name, v, want) => {
    expect(toNum(v)).toBe(want)
  })
})

describe("formatRupiah fallbacks", () => {
  it.each<[string, string | number | undefined]>([
    ["undefined", undefined],
    ["empty string", ""],
    ["junk", "abc"],
    ["infinity", Number.POSITIVE_INFINITY],
  ])("%s", (_name, v) => {
    expect(formatRupiah(v, "-")).toBe("-")
  })

  it("keeps the minus sign on a negative amount", () => {
    expect(formatRupiah(-2500)).toBe("-Rp2.500")
  })
})

describe("formatPercent", () => {
  it.each<[string, string | number | null | undefined, string]>([
    ["whole", 5, "5%"],
    ["stored with 2 decimals", "5.00", "5%"],
    ["a single decimal", "2.50", "2,5%"],
    ["up to 2 decimals", 12.25, "12,25%"],
    ["rounds to 2", 33.333, "33,33%"],
    ["full discount", "100.00", "100%"],
    ["null", null, ""],
    ["empty", "", ""],
    ["junk", "abc", ""],
  ])("%s", (_name, v, want) => {
    expect(formatPercent(v)).toBe(want)
  })
})

describe("formatNumber", () => {
  it.each<[string, string | number | null | undefined, string]>([
    ["thousands", 1234567, "1.234.567"],
    ["decimal comma", "1234567.5", "1.234.567,5"],
    ["the value 0 is a number, not the fallback", 0, "0"],
    ["null", null, "-"],
    ["undefined", undefined, "-"],
    ["empty string", "", "-"],
    ["junk", "abc", "-"],
  ])("%s", (_name, v, want) => {
    expect(formatNumber(v, "-")).toBe(want)
  })

  it("defaults the fallback to 0", () => {
    expect(formatNumber(null)).toBe("0")
  })
})

// Noon UTC: same day, UTC-12..+11.
describe("formatDate and formatDateTime", () => {
  it("prints an Indonesian short date", () => {
    expect(formatDate("2026-09-24T12:00:00Z")).toBe("24 Sep 2026")
  })

  it("adds the time after a comma", () => {
    expect(formatDateTime("2026-09-24T12:00:00Z")).toMatch(/^24 Sep 2026, \d{2}\.\d{2}$/)
  })

  it.each([formatDate, formatDateTime])("returns an empty string for no date", (fn) => {
    expect(fn(null)).toBe("")
    expect(fn(undefined)).toBe("")
    expect(fn("")).toBe("")
  })

  it.each([formatDate, formatDateTime])("returns an unparseable value as given", (fn) => {
    expect(fn("bukan tanggal")).toBe("bukan tanggal")
  })
})

// Dates stay WIB in any browser zone.
describe("dates read in WIB from any browser zone", () => {
  beforeEach(() => vi.stubEnv("TZ", "America/Los_Angeles"))
  afterEach(() => vi.unstubAllEnvs())

  it.each<[string, string]>([
    ["a date-only value keeps its day", "2026-09-27"],
    ["a DATE column at UTC midnight keeps its day", "2026-09-27T00:00:00Z"],
    ["a WIB midnight keeps its day", "2026-09-27T00:00:00+07:00"],
  ])("%s", (_name, iso) => {
    expect(formatDate(iso)).toBe("27 Sep 2026")
  })

  it("puts a UTC evening on the next WIB day", () => {
    expect(formatDate("2026-09-27T20:00:00Z")).toBe("28 Sep 2026")
    expect(formatDateTime("2026-09-27T20:05:00Z")).toBe("28 Sep 2026, 03.05")
  })

  it("prints the unpadded day in WIB", () => {
    expect(formatDateShort("2026-09-04T20:00:00Z")).toBe("5 Sep 2026")
    expect(formatDateShort("2026-08-04T12:00:00Z")).toBe("4 Agu 2026")
    expect(formatDateShort("")).toBe("")
    expect(formatDateShort("bukan tanggal")).toBe("bukan tanggal")
  })
})

describe("formatAddress", () => {
  it.each([
    {
      name: "line breaks and stray spaces",
      input:
        "GEDUNG TCC LT 11 JL KH MAS MANSYUR KAV 126 ,  \n RT 009,  RW 003, KARET TENGSIN,  \n DKI JAKARTA 10220",
      want: "GEDUNG TCC LT 11 JL KH MAS MANSYUR KAV 126, RT 009, RW 003, KARET TENGSIN, DKI JAKARTA 10220",
    },
    {
      name: "a glued postal code",
      input: "CIRACAS JAKARTA TIMUR,13740",
      want: "CIRACAS JAKARTA TIMUR, 13740",
    },
    {
      name: "house number lists stay",
      input: "Blok G No. 2,6,8, Jl. Hayam wuruk No.2-5",
      want: "Blok G No. 2,6,8, Jl. Hayam wuruk No.2-5",
    },
    {
      name: "doubled and trailing commas",
      input: " , Jl. A,, Jakarta ,\r\n",
      want: "Jl. A, Jakarta",
    },
    { name: "blank", input: "  \n ", want: "" },
    { name: "missing", input: undefined, want: "" },
  ])("$name", ({ input, want }) => {
    expect(formatAddress(input)).toBe(want)
  })
})

describe("formatRupiahAxis fractions", () => {
  it("keeps a single decimal on half steps", () => {
    expect(formatRupiahAxis(1_500_000_000)).toBe("Rp1,5M")
    expect(formatRupiahAxis(2_500_000)).toBe("Rp2,5Jt")
  })
})

describe("formatPhone", () => {
  it.each([
    ["+62", "81234567890", "+62 81234567890"],
    ["+62", "081234567890", "+62 81234567890"],
    ["+65", " 91234567 ", "+65 91234567"],
    ["+62", "+6581234567", "+6581234567"],
    [undefined, "81234567890", "81234567890"],
    ["+62", "", undefined],
    ["+62", undefined, undefined],
  ])("%s %s", (dial, phone, want) => {
    expect(formatPhone(dial, phone)).toBe(want)
  })
})

// Same cases as TestFnDiscountShares in Go.
describe("discountShares", () => {
  it.each([
    ["remainder by fraction, tie to first", 5, [1, 1, 1, 3], [0.84, 0.83, 0.83, 2.5]],
    ["largest fractions take the sen", 100, [30, 30.01, 40], [30, 30.01, 39.99]],
    ["equal lines, 1 sen left", 100, [100, 100, 100], [33.34, 33.33, 33.33]],
    ["equal halves, tie to first", 100.01, [5000, 5000], [50.01, 50]],
    ["fraction tie to larger gross", 0.04, [0.01, 0.03, 0.04], [0, 0.02, 0.02]],
    ["equal lines, remainder 1", 0.04, [1, 1, 1], [0.02, 0.01, 0.01]],
    ["equal lines, remainder 2", 0.05, [1, 1, 1], [0.02, 0.02, 0.01]],
    ["lines with gross 0 take nothing", 10, [0, 20, 0], [0, 10, 0]],
    ["no discount", 0, [10, 20], [0, 0]],
    ["nothing to spread", 0, [0, 0], [0, 0]],
    ["whole gross", 35000, [30000, 5000], [30000, 5000]],
    ["whole gross, fractional lines", 100, [33.33, 33.33, 33.34], [33.33, 33.33, 33.34]],
    ["total 1 sen below gross", 99.99, [33.33, 33.33, 33.34], [33.33, 33.33, 33.33]],
    [
      "total 1 sen below gross, small lines",
      0.05,
      [0.01, 0.01, 0.01, 0.03],
      [0.01, 0.01, 0.01, 0.02],
    ],
    ["no lines", 0, [], []],
  ])("%s", (_, nominal, gross, want) => {
    expect(discountShares(nominal, gross)).toEqual(want)
  })

  it.each([
    [30.01, [10, 20]],
    [1, [0]],
    [-1, [10]],
  ])("refuses %s over %j", (nominal, gross) => {
    expect(discountShares(nominal, gross)).toBeNull()
  })

  // Random tables: no net below 0.
  it("never takes more than a line's gross", () => {
    let seed = 134
    const next = (max: number) => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed % (max + 1)
    }
    for (let c = 0; c < 500; c++) {
      const sizes = [4, 999, 99_999_999]
      const gross = Array.from({ length: 1 + next(7) }, () => next(sizes[next(2)]))
      const total = gross.reduce((s, v) => s + v, 0)
      const nominal = next(1) ? next(total) : Math.max(0, total - next(3))
      const shares = discountShares(
        nominal / 100,
        gross.map((g) => g / 100),
      )
      expect(shares).not.toBeNull()
      const sen = (shares ?? []).map((s) => Math.round(s * 100))
      sen.forEach((s, i) => {
        expect(s).toBeGreaterThanOrEqual(0)
        expect(s).toBeLessThanOrEqual(gross[i])
      })
      expect(sen.reduce((s, v) => s + v, 0)).toBe(nominal)
    }
  })
})

describe("applyDiscountSteps", () => {
  // Same table as the API.
  const tables = import.meta.glob<{
    cases: { name: string; gross: string; steps: StepValueText[]; amounts?: string[] }[]
  }>("../../../api/internal/shared/validate/testdata/discount_steps.json", {
    eager: true,
    import: "default",
  })
  const priced = Object.values(tables)[0].cases.filter((c) => c.amounts)

  it.each(priced)("$name", (c) => {
    const steps = c.steps.map((s) => ({ kind: s.kind, value: Number(s.value) }))
    expect(applyDiscountSteps(steps, Number(c.gross))).toEqual(c.amounts?.map(Number))
  })

  it("lets a nominal run past the gross", () => {
    expect(applyDiscountSteps([{ kind: "nominal", value: 150 }], 100)).toEqual([150])
  })
})

type StepValueText = { kind: "pct" | "nominal"; value: string }
