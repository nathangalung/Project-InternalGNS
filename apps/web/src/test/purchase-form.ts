import { emptyLine, type PurchaseFormValues } from "@/features/purchases/purchaseInput"
import type { PurchaseNeedRow } from "@/types/api"

export const need: PurchaseNeedRow = {
  poItemId: 31,
  poId: 9,
  quotationId: 70,
  poNumber: "PO-KLIEN-1",
  clientName: "PT Samudra",
  lineNumber: 1,
  itemId: 5,
  itemName: "Tali Tambat",
  itemCode: "190105",
  unitId: 2,
  unitCode: "PCS",
  qty: "50.000",
  coveredQty: "0.000",
  orderedQty: "10.000",
  needQty: "40.000",
  stockQty: "3.000",
  vendorId: 4,
  vendorName: "Toko Baut",
  unitCost: "11000.00",
}

export function filled(over: Partial<PurchaseFormValues> = {}): PurchaseFormValues {
  return {
    vendorId: 4,
    vendorName: "Toko Baut",
    purchaseDate: "2026-12-01",
    expectedDate: "",
    receiptNo: " NT-1 ",
    shippingCost: "1000",
    ppnAmount: "",
    notes: " ",
    lines: [
      {
        key: "a",
        itemId: 5,
        itemName: "Tali",
        unitId: 2,
        qty: "2.5",
        unitPrice: "1000.1",
        poItemId: 31,
      },
      {
        ...emptyLine("b"),
        itemId: 6,
        itemName: "Baut",
        unitId: 2,
        qty: "1",
        unitPrice: "500",
      },
    ],
    ...over,
  }
}
