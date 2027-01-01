import { afterEach, describe, expect, it, vi } from "vitest"
import { button, click, mount, unmount } from "@/test/dom"
import InvoiceFilter, { type InvoiceFilterValues } from "./InvoiceFilter"
import { invoiceListParams } from "./list"

const queue: InvoiceFilterValues = {
  createdPreset: "all",
  createdStart: "",
  createdEnd: "",
  duePreset: "all",
  dueStart: "",
  dueEnd: "",
  statuses: [],
  minTotal: "",
  maxTotal: "",
  awaiting: true,
}

afterEach(unmount)

describe("InvoiceFilter on the awaiting replacement queue", () => {
  it.each([
    ["a picked status", ["Dibayar"], "paid", undefined],
    ["no status", [], "cancelled", "true"],
  ] as const)("asks for what %s means", async (_name, picks, status, awaiting) => {
    const onApply = vi.fn()
    await mount(<InvoiceFilter onClose={() => {}} onApply={onApply} initialValues={queue} />)
    for (const label of picks) await click(button(label))
    await click(button("Terapkan"))
    const params = invoiceListParams("", onApply.mock.calls[0][0], 10, 0)
    expect([params.effectiveStatus, params.awaitingReplacement]).toEqual([status, awaiting])
  })
})
