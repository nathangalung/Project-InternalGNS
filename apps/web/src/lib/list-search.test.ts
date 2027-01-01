import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  amount,
  compact,
  csvOf,
  isoDay,
  knownValue,
  type ListSchema,
  listSearchValidator,
  positiveInt,
  readList,
  readRange,
  totalError,
  trimmed,
  writeList,
  writeRange,
} from "./list-search"

type Filters = { status: "all" | "active" | "inactive"; tags: string[] }
type SortKey = "name" | "createdAt"

const schema: ListSchema<Filters, SortKey> = {
  filters: { status: "all", tags: [] },
  sortKeys: ["name", "createdAt"],
  sort: { key: "createdAt", dir: "desc" },
  readFilters: (raw) => ({
    status: knownValue(raw.status, ["active", "inactive"]) ?? "all",
    tags: csvOf(raw.tags, ["a", "b", "c"]),
  }),
  writeFilters: (f) => ({
    status: f.status === "all" ? undefined : f.status,
    tags: f.tags.length > 0 ? f.tags.join(",") : undefined,
  }),
}

describe("totalError", () => {
  it.each([
    ["5.000.000", "10", true],
    ["10", "5.000.000", false],
    ["10", "10", false],
    ["", "10", false],
    ["10", "", false],
  ])("%s to %s", (min, max, refused) => {
    expect(totalError(min, max)).toBe(
      refused ? "Total minimum tidak boleh lebih dari total maksimum." : null,
    )
  })
})

describe("field parsers", () => {
  it.each<[unknown, string | undefined]>([
    ["  baut ", "baut"],
    ["", undefined],
    ["   ", undefined],
    [2026, "2026"],
    [true, undefined],
    [null, undefined],
    [{ a: 1 }, undefined],
    [Number.NaN, undefined],
  ])("trimmed(%j) is %j", (raw, want) => {
    expect(trimmed(raw)).toBe(want)
  })

  it.each<[unknown, number | undefined]>([
    [3, 3],
    ["3", 3],
    [" 4 ", 4],
    [0, undefined],
    [-2, undefined],
    [1.5, undefined],
    ["abc", undefined],
    ["", undefined],
    [10_001, undefined],
    [null, undefined],
  ])("positiveInt(%j) is %j", (raw, want) => {
    expect(positiveInt(raw)).toBe(want)
  })

  it("keeps only allowed values", () => {
    expect(knownValue("b", ["a", "b"])).toBe("b")
    expect(knownValue("z", ["a", "b"])).toBeUndefined()
    expect(knownValue(1, ["a", "b"])).toBeUndefined()
  })

  it.each<[unknown, string[]]>([
    ["a,b", ["a", "b"]],
    [" b , a ", ["b", "a"]],
    ["a,z,a", ["a"]],
    [
      ["c", "a", 3],
      ["c", "a"],
    ],
    ["", []],
    [5, []],
  ])("csvOf(%j) is %j", (raw, want) => {
    expect(csvOf(raw, ["a", "b", "c"])).toEqual(want)
  })

  it.each<[unknown, string | undefined]>([
    ["2026-10-12", "2026-10-12"],
    ["2026-02-30", undefined],
    ["2026-1-2", undefined],
    ["12/10/2026", undefined],
    [20261012, undefined],
  ])("isoDay(%j) is %j", (raw, want) => {
    expect(isoDay(raw)).toBe(want)
  })

  it.each<[unknown, string | undefined]>([
    ["1.500.000", "1500000"],
    ["200.000,50", "200000"],
    ["Rp 200.000", "200000"],
    [",50", undefined],
    [250000, "250000"],
    ["0", undefined],
    ["007", "7"],
    ["abc", undefined],
    [null, undefined],
  ])("amount(%j) is %j", (raw, want) => {
    expect(amount(raw)).toBe(want)
  })

  it("drops undefined keys", () => {
    expect(compact({ a: 1, b: undefined, c: "" })).toEqual({ a: 1, c: "" })
  })
})

describe("date range", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // At 10:00 WIB on 12 October 2026.
    vi.setSystemTime(new Date("2026-10-12T03:00:00Z"))
  })
  afterEach(() => vi.useRealTimers())

  it.each<[string, unknown, unknown, unknown, ReturnType<typeof readRange>]>([
    [
      "absent seeds 30 days",
      undefined,
      undefined,
      undefined,
      {
        preset: "all",
        start: "2026-09-12",
        end: "2026-10-12",
      },
    ],
    [
      "a preset takes today's bounds",
      "last-7-days",
      "2020-01-01",
      undefined,
      {
        preset: "last-7-days",
        start: "2026-10-05",
        end: "2026-10-12",
      },
    ],
    [
      "custom keeps its days",
      "custom",
      "2026-01-01",
      "2026-01-31",
      {
        preset: "custom",
        start: "2026-01-01",
        end: "2026-01-31",
      },
    ],
    [
      "custom with a single day",
      "custom",
      "bad",
      "2026-01-31",
      {
        preset: "custom",
        start: "",
        end: "2026-01-31",
      },
    ],
    [
      "custom with no valid day is all",
      "custom",
      "x",
      "y",
      {
        preset: "all",
        start: "2026-09-12",
        end: "2026-10-12",
      },
    ],
    [
      "an unknown preset is all",
      "kemarin",
      undefined,
      undefined,
      {
        preset: "all",
        start: "2026-09-12",
        end: "2026-10-12",
      },
    ],
  ])("%s", (_name, preset, from, to, want) => {
    expect(readRange(preset, from, to)).toEqual(want)
  })

  it.each<[ReturnType<typeof readRange>, ReturnType<typeof writeRange>]>([
    [{ preset: "all", start: "2026-09-12", end: "2026-10-12" }, {}],
    [
      { preset: "last-30-days", start: "2026-09-12", end: "2026-10-12" },
      { preset: "last-30-days" },
    ],
    [
      { preset: "custom", start: "2026-01-01", end: "2026-01-31" },
      { preset: "custom", from: "2026-01-01", to: "2026-01-31" },
    ],
    [
      { preset: "custom", start: "", end: "2026-01-31" },
      { preset: "custom", to: "2026-01-31" },
    ],
    [{ preset: "custom", start: "", end: "" }, {}],
  ])("writes %j as %j", (range, want) => {
    expect(writeRange(range)).toEqual(want)
  })
})

describe("readList", () => {
  it("reads an empty search as the defaults", () => {
    expect(readList(schema, {})).toEqual({
      q: "",
      page: 1,
      per: 10,
      filters: { status: "all", tags: [] },
      sort: { key: "createdAt", dir: "desc" },
    })
  })

  it("reads every field", () => {
    const raw = { q: " X/2026 ", page: "3", per: 15, status: "active", tags: "b", sort: "name" }
    expect(readList(schema, { ...raw, dir: "desc" })).toEqual({
      q: "X/2026",
      page: 3,
      per: 15,
      filters: { status: "active", tags: ["b"] },
      sort: { key: "name", dir: "desc" },
    })
  })

  it("ignores malformed values", () => {
    const raw = { q: { x: 1 }, page: "abc", per: 7, status: "zz", tags: "z", sort: "price" }
    expect(readList(schema, raw)).toEqual(readList(schema, {}))
  })

  it("sorts ascending when the direction is missing or malformed", () => {
    expect(readList(schema, { sort: "name", dir: "up" }).sort).toEqual({ key: "name", dir: "asc" })
  })

  it("has no sort without sort keys", () => {
    const plain: ListSchema<Record<string, never>> = {
      filters: {},
      readFilters: () => ({}),
      writeFilters: () => ({}),
    }
    expect(readList(plain, { sort: "name", dir: "asc" }).sort).toBeNull()
  })
})

describe("writeList", () => {
  it("leaves defaults out", () => {
    expect(writeList(schema, readList(schema, {}))).toEqual({})
  })

  it("writes what is off its default", () => {
    const state = {
      q: " baut ",
      page: 2,
      per: 5,
      filters: { status: "inactive" as const, tags: ["a", "c"] },
      sort: { key: "name" as const, dir: "asc" as const },
    }
    expect(writeList(schema, state)).toEqual({
      q: "baut",
      page: 2,
      per: 5,
      sort: "name",
      dir: "asc",
      status: "inactive",
      tags: "a,c",
    })
  })

  it("writes a changed direction on the default key", () => {
    const state = {
      ...readList(schema, {}),
      sort: { key: "createdAt" as const, dir: "asc" as const },
    }
    expect(writeList(schema, state)).toEqual({ sort: "createdAt", dir: "asc" })
  })

  it("keeps the page in range", () => {
    expect(writeList(schema, { ...readList(schema, {}), page: 0 })).toEqual({})
    expect(writeList(schema, { ...readList(schema, {}), page: 20_000 })).toEqual({ page: 10_000 })
  })

  it("validates a raw search to its sparse form", () => {
    const validate = listSearchValidator(schema)
    expect(validate({ page: "2", status: "zz", extra: "x" })).toEqual({ page: 2 })
    expect(validate(writeList(schema, readList(schema, { q: "a", tags: "b,a" })))).toEqual({
      q: "a",
      tags: "b,a",
    })
  })
})
