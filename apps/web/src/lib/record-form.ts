// Untouched fields take the record's current value.
export function keepOthers<T extends Record<string, unknown>>(start: T, typed: T, now: T): T {
  const out = { ...now }
  for (const key of Object.keys(typed) as (keyof T)[]) {
    if (typed[key] !== start[key]) out[key] = typed[key]
  }
  return out
}
