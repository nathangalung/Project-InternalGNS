import { JAKARTA_TZ } from "@/lib/date-range"

// Not loaded yet, never shown as zero.
export const PENDING_FIGURE = "-"

// NaN-safe string or null -> number.
export function toNum(v: string | number | null | undefined): number {
  if (v == null || v === "") return 0
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

// Sen only when present, always two digits.
export function formatRupiah(value: string | number | null | undefined, fallback = "Rp0"): string {
  if (value === null || value === undefined || value === "") return fallback
  const n = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(n) || n === 0) return fallback
  const sen = Math.round(n * 100) % 100 !== 0 ? 2 : 0
  const text = Math.abs(n).toLocaleString("id-ID", {
    minimumFractionDigits: sen,
    maximumFractionDigits: sen,
  })
  return `${n < 0 ? "-" : ""}Rp${text}`
}

// Client numbers may start PO.
export function poName(no: string): string {
  return /^po(?![a-z])/i.test(no) ? no : `PO ${no}`
}

export function formatNumber(value: number | string | null | undefined, fallback = "0"): string {
  if (value === null || value === undefined || value === "") return fallback
  const n = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return n.toLocaleString("id-ID")
}

// Matches pdfgen.FormatPct: "5%", "2,5%".
export function formatPercent(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return ""
  const n = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(n)) return ""
  return `${n.toLocaleString("id-ID", { maximumFractionDigits: 2, useGrouping: false })}%`
}

// Compact rupiah axis ticks.
export function formatRupiahAxis(v: number): string {
  if (v < 0) return `-${formatRupiahAxis(-v)}`
  const short = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 })
  if (v >= 1_000_000_000) return `Rp${short(v / 1_000_000_000)}M`
  if (v >= 1_000_000) return `Rp${short(v / 1_000_000)}Jt`
  if (v >= 1_000) return `Rp${short(v / 1_000)}K`
  return `Rp${short(v)}`
}

// Parsed instant, or null.
function parseDate(iso: string): Date | null {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}

// Date-only values keep their WIB day.
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = parseDate(iso)
  if (!d) return iso
  return d.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: JAKARTA_TZ,
  })
}

// Unpadded day, in WIB.
export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = parseDate(iso)
  if (!d) return iso
  return d.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: JAKARTA_TZ,
  })
}

// Date plus hh:mm, in WIB.
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = parseDate(iso)
  if (!d) return iso
  const time = d.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: JAKARTA_TZ,
  })
  return `${formatDate(iso)}, ${time}`
}

// Rupiah in whole sen.
function toSen(rp: number): number {
  return Math.round(rp * 100)
}

// Half up, like Postgres ROUND.
function divRound(a: bigint, b: bigint): bigint {
  const q = a / b
  return (a % b) * BigInt(2) >= b ? q + BigInt(1) : q
}

// Sums in sen to avoid float noise.
export function sumRupiah(values: number[]): number {
  return values.reduce((sum, v) => sum + toSen(v), 0) / 100
}

// Rounded to sen as subtotal stores it.
export function lineNet(qty: number, price: number, discountPct = 0): number {
  const n = BigInt(toSen(qty)) * BigInt(toSen(price)) * BigInt(10_000 - toSen(discountPct))
  return Number(divRound(n, BigInt(1_000_000))) / 100
}

// Mirrors fn_discount_shares, null above the total.
export function discountShares(nominal: number, gross: number[]): number[] | null {
  const n = BigInt(toSen(nominal))
  const g = gross.map((v) => BigInt(toSen(v)))
  const total = g.reduce((s, v) => s + v, 0n)
  if (n < 0n || n > total) return null
  if (total === 0n) return g.map(() => 0)
  // Largest remainder in sen, never above gross.
  const parts = g.map((v, i) => ({ i, v, f: (n * v) / total, r: (n * v) % total }))
  const left = n - parts.reduce((s, p) => s + p.f, 0n)
  // Bigint to number keeps the sign.
  const order = [...parts].sort((a, b) => Number(b.r - a.r) || Number(b.v - a.v) || a.i - b.i)
  for (const p of order.slice(0, Number(left))) p.f += 1n
  return parts.map((p) => Number(p.f) / 100)
}

// One discount step as numbers.
export type StepValue = { kind: "pct" | "nominal"; value: number }

// Mirrors fn_discount_steps_apply, each step compounds.
export function applyDiscountSteps(steps: StepValue[], gross: number): number[] {
  let base = BigInt(toSen(gross))
  return steps.map((s) => {
    const sen =
      s.kind === "pct"
        ? divRound(base * BigInt(toSen(s.value)), BigInt(10_000))
        : BigInt(toSen(s.value))
    base -= sen
    return Number(sen) / 100
  })
}

// Per line tax, untaxed at face value.
export function computeTaxBreakdown(
  lineNets: number[],
  withPPN = true,
  untaxed = 0,
): {
  subtotal: number
  dppNilaiLain: number
  ppnAmount: number
  grandTotal: number
} {
  let net = toSen(untaxed)
  let dpp = 0
  let ppn = 0
  for (const rp of lineNets) {
    const sen = toSen(rp)
    const lineDpp = divRound(BigInt(sen) * BigInt(11), BigInt(12))
    net += sen
    if (!withPPN) continue
    dpp += Number(lineDpp)
    ppn += Number(divRound(lineDpp * BigInt(12), BigInt(100)))
  }
  return {
    subtotal: net / 100,
    dppNilaiLain: dpp / 100,
    ppnAmount: ppn / 100,
    grandTotal: (net + ppn) / 100,
  }
}

// Mirrors pdfgen.NormalizeAddress.
export function formatAddress(value: string | null | undefined): string {
  const parts = (value ?? "")
    .replace(/\r\n|\r|\n/g, ",")
    .replace(/\s+/g, " ")
    .split(/\s*,\s*/)
    .map((p) => p.trim())
    .filter((p) => p !== "")
  let out = ""
  for (const p of parts) {
    if (out !== "") out += /\d$/.test(out) && /^\d+$/.test(p) ? "," : ", "
    out += p
  }
  return out
}

// Mirrors pdfgen.InternationalPhone: dial code, trunk dropped.
export function formatPhone(
  dialCode: string | undefined,
  phone: string | undefined,
): string | undefined {
  const p = phone?.trim()
  if (!p) return undefined
  if (!dialCode || p.startsWith("+")) return p
  return `${dialCode} ${p.replace(/^0/, "")}`
}
