// Round ticks holding 0 and every value.
export function niceTicks(values: number[], minStep = 1): number[] {
  const peak = Math.max(...values, 0)
  const low = Math.min(...values, 0)
  if (peak === low) return [0, 1, 2, 3, 4].map((i) => i * minStep)
  // About 5 steps of 1, 2 or 5.
  const raw = (peak - low) / 5
  const mag = 10 ** Math.floor(Math.log10(raw))
  const unit = [1, 2, 5, 10].find((u) => u * mag >= raw) ?? 10
  const step = Math.max(unit * mag, minStep)
  const first = Math.floor(low / step)
  const n = Math.ceil(peak / step) - first
  return Array.from({ length: n + 1 }, (_, i) => (first + i) * step)
}
