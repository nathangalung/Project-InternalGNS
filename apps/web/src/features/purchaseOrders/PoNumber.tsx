import { PO_NUMBER_MISSING } from "./PurchaseOrderDetail/poEditRules"

// Kept whole, wraps only when wider.
export default function PoNumber({ value }: { value?: string }) {
  if (value) return <span className="inline-block">{value}</span>
  return <span className="inline-block font-normal text-dark-500">{PO_NUMBER_MISSING}</span>
}
