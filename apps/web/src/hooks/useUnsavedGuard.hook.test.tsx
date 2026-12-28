import { act } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderHook } from "@/test/renderHook"
import { useUnsavedGuard } from "./useUnsavedGuard"

type Options = {
  shouldBlockFn: (p: { current: { pathname: string }; next: { pathname: string } }) => boolean
  enableBeforeUnload: () => boolean
}
const seen = vi.hoisted(() => ({ options: undefined as unknown }))
vi.mock("@tanstack/react-router", () => ({
  useBlocker: (o: unknown) => {
    seen.options = o
    return { status: "idle" }
  },
}))

const leaves = (pathname: string) =>
  (seen.options as Options).shouldBlockFn({
    current: { pathname: "/purchases/add" },
    next: { pathname },
  })
const unloads = () => (seen.options as Options).enableBeforeUnload()

describe("useUnsavedGuard", () => {
  beforeEach(() => {
    seen.options = undefined
  })

  it("asks only while something is typed", () => {
    const { rerender } = renderHook((dirty: boolean) => useUnsavedGuard(dirty), false as boolean)
    expect(leaves("/stock")).toBe(false)
    expect(unloads()).toBe(false)
    rerender(true)
    expect(leaves("/stock")).toBe(true)
    expect(unloads()).toBe(true)
  })

  it("lets the same page and an ended session through", () => {
    renderHook((dirty: boolean) => useUnsavedGuard(dirty), true)
    expect(leaves("/purchases/add")).toBe(false)
    expect(leaves("/login")).toBe(false)
  })

  it("stays quiet after a save", () => {
    const { result } = renderHook((dirty: boolean) => useUnsavedGuard(dirty), true)
    act(() => result.current.release())
    expect(leaves("/stock")).toBe(false)
  })
})
