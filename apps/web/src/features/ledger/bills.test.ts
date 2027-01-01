import { describe, expect, it } from "vitest"
import type { PaymentRow } from "@/types/api"
import { billParams, lateText, remaining } from "./bills"
import { BILL_FILTERS } from "./list-search"

const page = { limit: 10, offset: 0 }

describe("billParams", () => {
  it("asks for what is open by default", () => {
    expect(billParams("", BILL_FILTERS, null, page)).toEqual({
      state: "unpaid,partial,over",
      ...page,
    })
  })

  it("passes the rest", () => {
    const sort = { key: "no", dir: "desc" } as const
    expect(billParams("a", { state: "paid", late: true }, sort, page)).toEqual({
      q: "a",
      state: "paid",
      late: 1,
      sortBy: "no",
      sortDir: "desc",
      ...page,
    })
    expect(billParams("", { state: "all", late: false }, null, page).state).toBeUndefined()
  })
})

describe("remaining", () => {
  const row = (direction: string, amount: string, pphAmount = "0"): PaymentRow =>
    ({ direction, amount, pphAmount }) as PaymentRow

  it("counts money and withheld PPh of an invoice", () => {
    expect(remaining("receivables", "100.30", [row("in", "50.10"), row("in", "40", "10.20")])).toBe(
      "0.00",
    )
  })

  it("owes back only the client's money once cancelled", () => {
    const paid = [row("in", "90", "10")]
    expect(remaining("receivables", "100", paid)).toBe("0.00")
    expect(remaining("receivables", null, paid)).toBe("-90.00")
    expect(remaining("receivables", null, [...paid, row("out", "90")])).toBe("0.00")
  })

  it("goes below 0 for an overpaid purchase until it is refunded", () => {
    expect(remaining("payables", "0", [row("out", "100")])).toBe("-100.00")
    expect(remaining("payables", "0", [row("out", "100"), row("in", "100")])).toBe("0.00")
  })
})

it("names lateness", () => {
  expect(lateText(0)).toBe("")
  expect(lateText(3)).toBe("Terlambat 3 hari")
})
