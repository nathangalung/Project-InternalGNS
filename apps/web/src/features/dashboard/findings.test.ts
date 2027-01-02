import { describe, expect, it } from "vitest"
import type { DashboardBills, DashboardRankingRow, DashboardSummary } from "@/types/api"
import { billFindings, marginPct, salesFindings } from "./findings"

const sold = (sales: string, profit: string) =>
  ({ totalSales: sales, totalSalesProfit: profit }) as DashboardSummary
const client = (sharePct?: number): DashboardRankingRow => ({
  id: 7,
  name: "PT Laut",
  poCount: 3,
  quotationCount: 4,
  sharePct,
})
const keys = (rows: { key: string }[]) => rows.map((r) => r.key)

describe("marginPct", () => {
  it("is profit over sales, none without sales", () => {
    expect(marginPct(sold("2000000", "333000"))).toBe(16.7)
    expect(marginPct(sold("100", "-50"))).toBe(-50)
    expect(marginPct(sold("0", "0"))).toBeUndefined()
    expect(marginPct(undefined)).toBeUndefined()
  })
})

describe("salesFindings", () => {
  it.each([
    ["a drop of 3 points", "220", "190", ["margin_down"]],
    ["a smaller drop", "220", "191", []],
    ["a rise", "190", "250", []],
  ])("margin: %s", (_name, before, now, want) => {
    const rows = salesFindings({ summary: sold("1000", now), previous: sold("1000", before) })
    expect(keys(rows)).toEqual(want)
  })

  it("has no margin finding without an earlier sale", () => {
    expect(salesFindings({ summary: sold("1000", "10"), previous: sold("0", "0") })).toEqual([])
  })

  it.each([
    [40, ["client_concentration"]],
    [39.9, []],
    // The share is hidden.
    [undefined, []],
  ])("largest client at %s percent", (share, want) => {
    expect(keys(salesFindings({ clients: [client(share)] }))).toEqual(want)
  })

  it("links the records to follow up and counts the rest", () => {
    const record = (id: number, name: string, total: number) => ({ id, name, count: 3, total })
    const rows = salesFindings({
      followUps: {
        clientsStopped: [record(1, "PT Karang", 4), record(2, "PT Pelita", 4)],
        productsNeverOrdered: [record(9, "Kertas", 1)],
      },
    })
    expect(rows.map((r) => [r.title, r.rest])).toEqual([
      ["Ada 4 Klien yang Berhenti Memesan", 2],
      ["Ada 1 Produk Sering Ditawarkan tetapi Belum Pernah Dipesan", 0],
    ])
    expect(rows[0].links).toEqual([
      { kind: "client", id: 1, label: "PT Karang" },
      { kind: "client", id: 2, label: "PT Pelita" },
    ])
  })

  it("says nothing before the figures load", () => {
    expect(salesFindings({})).toEqual([])
  })
})

describe("billFindings", () => {
  const cash = (balance: string, receivable: string, payable: string): DashboardBills => ({
    receivables: [],
    outlook: { balance, receivable, payable },
  })
  it.each([
    ["enough cash", cash("50", "50", "100"), []],
    ["cash too small", cash("50", "20", "100"), ["cash_short"]],
    // An overdrawn account owes no vendor.
    ["nothing to pay", cash("-50", "0", "0"), []],
    ["no outlook for the role", { receivables: [] }, []],
    ["not loaded", undefined, []],
  ])("%s", (_name, bills, want) => {
    expect(keys(billFindings(bills))).toEqual(want)
  })

  it("names the shortage in rupiah", () => {
    expect(billFindings(cash("1000000", "500000", "4000000"))[0].title).toBe(
      "Kas Bisa Kurang Rp2.500.000 dalam 30 Hari",
    )
  })

  it.each([
    ["large and late", 60, "500", ["debtor_concentration"]],
    ["large, not late", 60, "0", []],
    ["late, not large", 39, "500", []],
  ])("largest debtor %s", (_name, sharePct, lateAmount, want) => {
    const row = { id: 3, name: "PT Kapal", count: 2, amount: "900", daysLate: 12 }
    expect(keys(billFindings({ receivables: [{ ...row, sharePct, lateAmount }] }))).toEqual(want)
  })
})
