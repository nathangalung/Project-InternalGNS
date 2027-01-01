import { act } from "react"
import { describe, expect, it } from "vitest"
import { renderHook } from "@/test/renderHook"
import { useRecordForm } from "./useRecordForm"

const storedRecord = { name: "Toko A", address: "Jl. Lama" }

describe("useRecordForm", () => {
  it("follows the record while nothing is typed", () => {
    const { result, rerender } = renderHook(useRecordForm<typeof storedRecord>, storedRecord)
    rerender({ ...storedRecord, address: "Jl. Baru" })
    expect(result.current.form.address).toBe("Jl. Baru")
    expect(result.current.dirty).toBe(false)
  })

  it("keeps typed input and merges the newest record", () => {
    const { result, rerender } = renderHook(useRecordForm<typeof storedRecord>, storedRecord)
    act(() => result.current.set({ name: "Toko B" }))
    const now = { ...storedRecord, address: "Jl. Baru" }
    rerender(now)
    expect(result.current.form).toEqual({ ...storedRecord, name: "Toko B" })
    expect(result.current.merged(now)).toEqual({ name: "Toko B", address: "Jl. Baru" })
  })

  it("starts over from the saved record", () => {
    const { result, rerender } = renderHook(useRecordForm<typeof storedRecord>, storedRecord)
    act(() => result.current.set({ name: "Toko B" }))
    act(() => result.current.restart({ ...storedRecord, name: "Toko B" }))
    expect(result.current.dirty).toBe(false)
    // The old read is still cached
    rerender({ ...storedRecord })
    expect(result.current.form.name).toBe("Toko B")
  })
})
