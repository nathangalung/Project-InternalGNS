import type { UnitRow } from "@/types/api"

// Normalised like fn_unit_text stores aliases.
export function normalizeUnitText(text: string): string {
  return text.toUpperCase().replace(/\s+/g, " ").trim().replace(/\.+$/, "").trim()
}

// Units by code and alias.
export type UnitIndex = Map<string, UnitRow>

// Codes win over aliases on clash.
export function unitIndex(units: readonly UnitRow[] | undefined): UnitIndex {
  const index: UnitIndex = new Map()
  for (const u of units ?? []) {
    for (const alias of u.aliases) index.set(normalizeUnitText(alias), u)
  }
  for (const u of units ?? []) index.set(normalizeUnitText(u.code), u)
  return index
}

// The unit a text names.
export function resolveUnit(index: UnitIndex, text: string): UnitRow | undefined {
  return index.get(normalizeUnitText(text))
}

export const UNKNOWN_UNIT = "Satuan tidak dikenali. Pilih dari daftar, atau kosongkan."

// Typed but unpicked text names a unit too.
export function typedUnit(
  units: UnitRow[],
  code: string,
  typed: string,
): UnitRow | "unknown" | null {
  const text = code || typed.trim()
  if (!text) return null
  return units.find((u) => u.code === text) ?? resolveUnit(unitIndex(units), text) ?? "unknown"
}

// Unknown text stays upper-cased for fixing.
export function unitCode(index: UnitIndex, text: string): string {
  return resolveUnit(index, text)?.code ?? text.trim().toUpperCase()
}

// Alias hit, only when otherwise unseen.
function aliasHit(unit: UnitRow, q: string): string | undefined {
  if (unit.code.toUpperCase().includes(q) || (unit.name ?? "").toUpperCase().includes(q)) {
    return undefined
  }
  return unit.aliases.find((a) => a === q) ?? unit.aliases.find((a) => a.includes(q))
}

function matches(unit: UnitRow, q: string): boolean {
  return (
    unit.code.toUpperCase().includes(q) ||
    (unit.name ?? "").toUpperCase().includes(q) ||
    unit.aliases.some((a) => a.includes(q))
  )
}

function exact(unit: UnitRow, q: string): boolean {
  return unit.code.toUpperCase() === q || unit.aliases.includes(q)
}

// Exact first, blank matches none, no retired.
export function matchUnits(units: readonly UnitRow[], query: string, limit = 5): UnitRow[] {
  const q = normalizeUnitText(query)
  if (!q) return []
  const hits = units.filter((u) => u.isActive && matches(u, q))
  return [...hits.filter((u) => exact(u, q)), ...hits.filter((u) => !exact(u, q))].slice(0, limit)
}

// Current units plus the line's retired one.
export function unitChoices(units: readonly UnitRow[] | undefined, kept: string): string[] {
  return (units ?? []).filter((u) => u.isActive || u.code === kept).map((u) => u.code)
}

// Picker row label.
export function unitLabel(unit: UnitRow): string {
  return unit.name ? `${unit.code} - ${unit.name}` : unit.code
}

// Names the alias a row matched.
export function unitOption(unit: UnitRow, query: string): string {
  const q = normalizeUnitText(query)
  const alias = q ? aliasHit(unit, q) : undefined
  return alias ? `${unitLabel(unit)} (${alias})` : unitLabel(unit)
}
