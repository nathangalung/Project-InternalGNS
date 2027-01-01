import { describe, expect, it } from "vitest"
import { ApiError } from "./api-client"
import {
  INLINE_LOOKUP,
  type LookupOptions,
  lookupThrow,
  queryClient,
  shouldRetry,
} from "./query-client"

describe("shouldRetry", () => {
  it.each<[string, number, unknown, boolean]>([
    ["a 404 is final", 0, new ApiError(404, null, "x"), false],
    ["a 403 is final", 0, new ApiError(403, null, "x"), false],
    ["a 5xx retries once", 0, new ApiError(503, null, "x"), true],
    ["a 5xx stops after 1 retry", 1, new ApiError(503, null, "x"), false],
    ["network error retries once", 0, new TypeError("Failed to fetch"), true],
  ])("%s", (_name, count, err, want) => {
    expect(shouldRetry(count, err)).toBe(want)
  })
})

describe("queryClient defaults", () => {
  const { queries, mutations } = queryClient.getDefaultOptions()

  it("sends a first outage to the error boundary and leaves 4xx inline", () => {
    const throwOnError = queries?.throwOnError
    if (typeof throwOnError !== "function") throw new Error("throwOnError must be a function")
    const decide = (err: Error, data?: unknown) => throwOnError(err, { state: { data } } as never)
    expect(decide(new ApiError(404, null, "x"))).toBe(false)
    expect(decide(new ApiError(403, null, "x"))).toBe(false)
    expect(decide(new ApiError(500, null, "x"))).toBe(true)
    expect(decide(new TypeError("Failed to fetch"))).toBe(true)
    // Loaded pages keep their input.
    expect(decide(new ApiError(502, null, "x"), [])).toBe(false)
    expect(decide(new TypeError("Failed to fetch"), { id: 1 })).toBe(false)
  })

  it("retries queries through shouldRetry and never retries a write", () => {
    expect(queries?.retry).toBe(shouldRetry)
    expect(mutations?.retry).toBe(0)
  })
})

// Absent key keeps the default.
describe("lookupThrow", () => {
  it.each<[string, LookupOptions, object]>([
    ["opts out", INLINE_LOOKUP, { throwOnError: false }],
    ["keeps the default when unset", {}, {}],
    ["keeps the default when undefined", { throwOnError: undefined }, {}],
  ])("%s", (_name, opts, want) => {
    expect(lookupThrow(opts)).toStrictEqual(want)
  })
})
