// Mirrors fn_spread_cost.

type Ratio = { n: bigint; d: bigint }

// Decimal text as ratio.
function ratio(v: string): Ratio {
  const m = /^\s*(\d*)(?:\.(\d*))?\s*$/.exec(v)
  if (!m || (m[1] === "" && !m[2])) return { n: 0n, d: 1n }
  const frac = m[2] ?? ""
  return { n: BigInt(`${m[1]}${frac}`), d: 10n ** BigInt(frac.length) }
}

// Half up, inputs never negative.
function roundDiv(n: bigint, d: bigint): bigint {
  return (2n * n + d) / (2n * d)
}

// Sen as "123.45".
function rupiah(sen: bigint): string {
  return `${sen / 100n}.${String(sen % 100n).padStart(2, "0")}`
}

function sen(v: string): bigint {
  const r = ratio(v)
  return roundDiv(r.n * 100n, r.d)
}

// ROUND(qty * unit_price, 2).
export function lineTotal(qty: string, unitPrice: string): string {
  const q = ratio(qty)
  const p = ratio(unitPrice)
  return rupiah(roundDiv(q.n * p.n * 100n, q.d * p.d))
}

// Largest remainder, null: goods_zero.
export function spreadShipping(shippingCost: string, lineTotals: string[]): string[] | null {
  const total = sen(shippingCost)
  const weights = lineTotals.map(sen)
  const sum = weights.reduce((a, b) => a + b, 0n)
  if (sum === 0n) return total > 0n ? null : weights.map(() => "0.00")
  const parts = weights.map((g, i) => ({ i, g, f: (total * g) / sum, r: (total * g) % sum }))
  let left = total - parts.reduce((a, p) => a + p.f, 0n)
  const order = [...parts].sort((a, b) =>
    a.r !== b.r ? (b.r > a.r ? 1 : -1) : a.g !== b.g ? (b.g > a.g ? 1 : -1) : a.i - b.i,
  )
  for (const p of order) {
    if (left <= 0n) break
    p.f += 1n
    left -= 1n
  }
  return parts.map((p) => rupiah(p.f))
}

// Landed unit cost, rounded.
export function landedUnitCost(lineTotal: string, share: string, qty: string): string {
  const q = ratio(qty)
  if (q.n === 0n) return "0.00"
  return rupiah(roundDiv((sen(lineTotal) + sen(share)) * q.d, q.n))
}
