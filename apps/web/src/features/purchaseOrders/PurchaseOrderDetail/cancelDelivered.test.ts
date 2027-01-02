import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api-client"
import { problem } from "@/test/problem"
import type { PoLineCoverage } from "@/types/api"
import { cancelLines, cancelReturns, returnErrors } from "./cancelDelivered"

describe("goods of a cancelled delivered PO", () => {
  const source = {
    kind: "purchase",
    purchaseLineId: 1,
    purchaseNo: "PB-1",
    purchaseStatus: "received",
    vendorName: "Toko",
    qty: "3.00",
    cost: "3001.50",
    ppn: "330",
  }
  const line = (kind: string, sources: object[]) =>
    ({ itemName: "Baut", unitCode: "PCS", kind, sources }) as PoLineCoverage
  const lines = cancelLines([
    line("goods", [
      source,
      { ...source, purchaseStatus: "ordered" },
      { kind: "stock", qty: "2", cost: "10" },
    ]),
    line("service", [source]),
  ])

  it("asks only about goods received for this PO", () => {
    expect(lines).toEqual([
      {
        id: 1,
        name: "Baut",
        qty: "3 PCS",
        purchaseNo: "PB-1",
        vendorName: "Toko",
        back: false,
        refund: "3331.50",
      },
    ])
  })

  it("sends only the lines going back", () => {
    expect(cancelReturns(lines)).toEqual([])
    expect(cancelReturns([{ ...lines[0], back: true, refund: "" }])).toEqual([
      { purchaseLineId: 1, refundAmount: "0" },
    ])
  })

  it("puts a refusal on its own line", () => {
    const err = new ApiError(
      422,
      problem(422, {
        fields: {
          "returns[0].purchaseLineId": "Belum diterima.",
          "returns[1].refundAmount": "Terlalu besar.",
          reason: "Isi alasan.",
          status: "Bukan Dikirim.",
        },
      }),
      "x",
    )
    const returns = [
      { purchaseLineId: 11, refundAmount: "1" },
      { purchaseLineId: 12, refundAmount: "1" },
    ]
    expect(returnErrors(err, returns)).toEqual({
      reason: "Isi alasan.",
      documentKey: undefined,
      refundNote: undefined,
      lines: { 11: "Belum diterima.", 12: "Terlalu besar." },
      banner: "Bukan Dikirim.",
    })
  })
})
