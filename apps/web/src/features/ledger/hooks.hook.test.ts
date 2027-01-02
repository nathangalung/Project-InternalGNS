import { act } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { presignPaymentProofUpload } from "@/features/invoices/api"
import { purchaseKeys } from "@/features/purchases/api"
import { ApiError } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import { invalidated, renderQueryHook, seed, until } from "@/test/query"
import * as api from "./api"
import { ledgerKeys } from "./api"
import type { Bill } from "./bills"
import {
  useAccounts,
  useAging,
  useCreateOpeningInvoice,
  useDeleteOpeningInvoice,
  usePay,
  usePayables,
  usePayments,
  usePurchaseReturns,
  useReceivables,
  useSaveAccount,
  useSetPurchaseTax,
  useSetReturnNote,
  useSetWithholdingSlip,
  useTaxRecap,
} from "./hooks"
import type { PaymentForm } from "./paymentForm"

vi.mock("./api", async (importOriginal) => {
  const real = await importOriginal<typeof import("./api")>()
  return {
    ledgerKeys: real.ledgerKeys,
    accounts: vi.fn(async () => []),
    createAccount: vi.fn(async () => {}),
    updateAccount: vi.fn(async () => {}),
    receivables: vi.fn(async () => ({ rows: [], total: 0 })),
    payables: vi.fn(async () => ({ rows: [], total: 0 })),
    aging: vi.fn(async () => ({})),
    payments: vi.fn(async () => []),
    payInvoice: vi.fn(async () => {}),
    createOpeningInvoice: vi.fn(async () => {}),
    deleteOpeningInvoice: vi.fn(async () => {}),
    payPurchase: vi.fn(async () => {}),
    setPurchaseTax: vi.fn(async () => {}),
    purchaseReturns: vi.fn(async () => []),
    setReturnNote: vi.fn(async () => {}),
    setWithholdingSlip: vi.fn(async () => {}),
    taxRecap: vi.fn(async () => ({})),
  }
})
vi.mock("@/features/invoices/api", () => ({ presignPaymentProofUpload: vi.fn() }))
vi.mock("@/lib/storage-upload", () => ({
  uploadWithFreshKey: vi.fn(async (presign: () => Promise<{ objectKey: string }>) => {
    return (await presign()).objectKey
  }),
}))

const m = vi.mocked(api)
const money = [
  ledgerKeys.accounts(),
  queryKeys.cashEntries.categories(),
  queryKeys.invoices.summary(),
  queryKeys.dashboard.summary("2026-01-01", "2027-01-01"),
  purchaseKeys.detail(1),
]
const bill: Bill = {
  side: "receivables",
  id: 4,
  no: "INV-1",
  party: "PT Samudra",
  due: "100.00",
  rowVersion: 2,
}
const form: PaymentForm = {
  accountId: null,
  entryDate: "2026-12-01",
  amount: "100",
  pphAmount: "",
  pphDocNo: "",
  note: "",
}
const pdf = (size = 1) => new File([new Uint8Array(size)], "bukti.pdf", { type: "application/pdf" })

async function settle(run: () => Promise<unknown>) {
  await act(async () => {
    await run().catch(() => undefined)
  })
}

describe("ledger hooks", () => {
  beforeEach(() => vi.clearAllMocks())

  it("reads every view", async () => {
    const { result } = renderQueryHook(() => [
      useAccounts(),
      useReceivables({ q: "a" }),
      usePayables({ late: 1 }),
      useAging("payables"),
      usePayments("receivables", 4),
      useTaxRecap({ dateFrom: "2026-12-01" }),
    ])
    await until(() => result.current.every((q) => q.isSuccess))
    expect(m.receivables).toHaveBeenCalledWith({ q: "a" })
    expect(m.payables).toHaveBeenCalledWith({ late: 1 })
    expect(m.aging).toHaveBeenCalledWith("payables")
    expect(m.payments).toHaveBeenCalledWith("receivables", 4)
  })

  it("records and removes an opening bill, refreshing all money", async () => {
    const { qc, result } = renderQueryHook(() => ({
      add: useCreateOpeningInvoice(),
      remove: useDeleteOpeningInvoice(),
    }))
    seed(qc, money)
    const input = { clientId: 9, invoiceNo: "INV-1", invoiceDate: "2026-09-10", total: "100" }
    await settle(() => result.current.add.mutateAsync(input))
    expect(m.createOpeningInvoice).toHaveBeenCalledWith(input)
    await settle(() => result.current.remove.mutateAsync(4))
    expect(m.deleteOpeningInvoice).toHaveBeenCalledWith(4)
    expect(invalidated(qc, money)).toEqual(money)
  })

  it("skips payments the role cannot read", () => {
    renderQueryHook(() => usePayments("payables", 4, false))
    expect(m.payments).not.toHaveBeenCalled()
  })

  it("uploads the proof, then records the payment and refreshes all money", async () => {
    vi.mocked(presignPaymentProofUpload).mockResolvedValue({
      uploadUrl: "/u",
      objectKey: "invoices/4/payment/b.pdf",
      expiresAt: 1,
    })
    const { qc, result } = renderQueryHook(() => usePay())
    seed(qc, money)
    await settle(() => result.current.mutateAsync({ bill, form, proof: pdf() }))
    expect(m.payInvoice).toHaveBeenCalledWith(
      4,
      expect.objectContaining({ paymentProofKey: "invoices/4/payment/b.pdf", amount: "100" }),
      2,
    )
    expect(invalidated(qc, money)).toEqual(money)
  })

  it("records without a proof, and pays a vendor", async () => {
    const { result } = renderQueryHook(() => usePay())
    await settle(() => result.current.mutateAsync({ bill, form }))
    expect(m.payInvoice).toHaveBeenCalledTimes(1)
    await settle(() => result.current.mutateAsync({ bill: { ...bill, side: "payables" }, form }))
    expect(m.payPurchase).toHaveBeenCalledWith(4, expect.objectContaining({ direction: "out" }), 2)
    expect(presignPaymentProofUpload).not.toHaveBeenCalled()
  })

  it("stops at a bad proof", async () => {
    const { result } = renderQueryHook(() => usePay())
    await settle(() => result.current.mutateAsync({ bill, form, proof: pdf(0) }))
    expect(m.payInvoice).not.toHaveBeenCalled()
  })

  it("reloads stale figures on a refusal", async () => {
    m.payInvoice.mockRejectedValueOnce(new ApiError(409, null, "Sudah diubah."))
    const { qc, result } = renderQueryHook(() => usePay())
    seed(qc, money)
    await settle(() => result.current.mutateAsync({ bill, form }))
    expect(invalidated(qc, money)).toEqual(money)
  })

  it("shows an account stored before its answer was lost", async () => {
    const input = { name: "BCA", openingBalance: "0", openingDate: "2026-12-01", isActive: true }
    const rows: { id: number }[] = []
    m.accounts.mockImplementation(async () => [...rows] as never)
    m.createAccount.mockImplementationOnce(async () => {
      rows.push({ id: 1 })
      throw new Error("Koneksi terputus.")
    })
    const { result } = renderQueryHook(() => ({ list: useAccounts(), save: useSaveAccount() }))
    await until(() => expect(result.current.list.data).toEqual([]))
    await settle(() => result.current.save.mutateAsync({ input }))
    await until(() => expect(result.current.list.data).toEqual([{ id: 1 }]))
  })

  it("stores a bukti potong", async () => {
    const { qc, result } = renderQueryHook(() => useSetWithholdingSlip(4))
    seed(qc, money)
    await settle(() => result.current.mutateAsync({ id: 9, pphDocNo: "BP-1", rowVersion: 1 }))
    expect(m.setWithholdingSlip).toHaveBeenCalledWith(4, 9, { pphDocNo: "BP-1" }, 1)
    expect(invalidated(qc, money)).toEqual(money)
  })

  it("saves accounts and the tax invoice", async () => {
    const input = { name: "BCA", openingBalance: "0", openingDate: "2026-12-01", isActive: true }
    const { result } = renderQueryHook(() => ({ a: useSaveAccount(), t: useSetPurchaseTax() }))
    await settle(() => result.current.a.mutateAsync({ input }))
    expect(m.createAccount).toHaveBeenCalledWith(input)
    await settle(() => result.current.a.mutateAsync({ id: 2, rowVersion: 3, input }))
    expect(m.updateAccount).toHaveBeenCalledWith(2, input, 3)
    await settle(() => result.current.a.mutateAsync({ id: 2, input }))
    expect(m.updateAccount).toHaveBeenLastCalledWith(2, input, 0)
    await settle(() =>
      result.current.t.mutateAsync({ id: 7, input: { ppnAmount: "11" }, rowVersion: 1 }),
    )
    expect(m.setPurchaseTax).toHaveBeenCalledWith(7, { ppnAmount: "11" }, 1)
  })

  it("reads returns and reloads money after a return note", async () => {
    const { result, qc } = renderQueryHook(() => ({
      returns: usePurchaseReturns(7),
      note: useSetReturnNote(),
    }))
    await settle(async () => {})
    expect(m.purchaseReturns).toHaveBeenCalledWith(7)
    seed(qc, money)
    await settle(() =>
      result.current.note.mutateAsync({
        id: 7,
        poId: 9,
        input: { ppnAmount: "11" },
        rowVersion: 1,
      }),
    )
    expect(m.setReturnNote).toHaveBeenCalledWith(7, 9, { ppnAmount: "11" }, 1)
    expect(invalidated(qc, money)).toEqual(money)
  })
})
