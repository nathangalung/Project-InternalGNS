import { afterEach, describe, expect, it, vi } from "vitest"
import { button, click, mount, type, unmount } from "@/test/dom"
import DiscountModal from "./DiscountModal"
import { STEP_PCT_INVALID, STEPS_OVER } from "./discount"

afterEach(unmount)

function text(): string {
  return document.body.textContent ?? ""
}

function inputs(): HTMLInputElement[] {
  return [...document.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')]
}

function radio(row: number, value: string): HTMLInputElement {
  const step = document.querySelectorAll('[data-testid="discount-step"]')[row]
  const el = step?.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)
  if (!el) throw new Error(`no radio ${value} in row ${row}`)
  return el
}

function total(): string {
  return document.querySelector('[data-testid="discount-total"]')?.textContent ?? ""
}

describe("DiscountModal", () => {
  it("saves a single percent in percent mode", async () => {
    const onSuccess = vi.fn()
    await mount(
      <DiscountModal
        open
        onOpenChange={vi.fn()}
        initialDiscount={0}
        productTotal={200000}
        onSuccess={onSuccess}
      />,
    )
    expect(radio(0, "pct").checked).toBe(true)
    expect(button("Simpan Data").disabled).toBe(true)
    await type(inputs()[0], "2,5")
    expect(text()).toContain("Potongan Rp5.000")
    expect(total()).toBe("Total diskon Rp5.000 dari total produk Rp200.000.")
    await click(button("Simpan Data"))
    expect(onSuccess).toHaveBeenCalledWith(2.5, null)
  })

  it("stacks several steps and compounds them", async () => {
    const onSuccess = vi.fn()
    await mount(
      <DiscountModal
        open
        onOpenChange={vi.fn()}
        initialDiscount={10}
        productTotal={1000000}
        onSuccess={onSuccess}
      />,
    )
    await click(button("Tambah Diskon"))
    await click(radio(1, "nominal"))
    await type(inputs()[1], "50.000")
    await click(button("Tambah Diskon"))
    await type(inputs()[2], "2,5")
    expect(text()).toContain("Potongan Rp100.000")
    expect(text()).toContain("Potongan Rp50.000")
    expect(text()).toContain("Potongan Rp21.250")
    expect(total()).toBe("Total diskon Rp171.250 dari total produk Rp1.000.000.")
    await click(button("Simpan Data"))
    expect(onSuccess).toHaveBeenCalledWith(0, [
      { kind: "pct", value: 10 },
      { kind: "nominal", value: 50000 },
      { kind: "pct", value: 2.5 },
    ])
  })

  it("refuses a bad step and a total above the products", async () => {
    await mount(
      <DiscountModal
        open
        onOpenChange={vi.fn()}
        initialDiscount={0}
        initialSteps={[{ kind: "nominal", value: 5000 }]}
        productTotal={10000}
        onSuccess={vi.fn()}
      />,
    )
    expect(inputs()[0].value).toBe("5.000")
    await click(button("Tambah Diskon"))
    await type(inputs()[1], "0")
    expect(text()).toContain(STEP_PCT_INVALID)
    expect(button("Simpan Data").disabled).toBe(true)
    await click(radio(1, "nominal"))
    await type(inputs()[1], "5.000,01")
    expect(text()).toContain(STEPS_OVER)
    expect(button("Simpan Data").disabled).toBe(true)
  })

  it("removes every step to clear the discount", async () => {
    const onSuccess = vi.fn()
    await mount(
      <DiscountModal
        open
        onOpenChange={vi.fn()}
        initialDiscount={5}
        productTotal={10000}
        onSuccess={onSuccess}
      />,
    )
    await click(button("Hapus Diskon 1"))
    expect(text()).toContain("Tanpa diskon.")
    await click(button("Simpan Data"))
    expect(onSuccess).toHaveBeenCalledWith(0, null)
  })

  it("stops adding at 10 steps", async () => {
    await mount(
      <DiscountModal
        open
        onOpenChange={vi.fn()}
        initialDiscount={0}
        initialSteps={Array.from({ length: 10 }, () => ({ kind: "pct" as const, value: 1 }))}
        productTotal={10000}
        onSuccess={vi.fn()}
      />,
    )
    expect(button("Tambah Diskon").disabled).toBe(true)
  })
})
