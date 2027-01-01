import {
  keepPreviousData,
  type QueryClient,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { useCallback, useEffect, useRef, useState } from "react"
import { profitKey } from "@/features/profit/hooks"
import { purchaseKeys } from "@/features/purchases/api"
import * as quotationsApi from "@/features/quotations/api"
import { nextExpiry } from "@/features/quotations/draftEdit"
import { STALE_QUOTATION, statusChangeToast } from "@/features/quotations/status"
import { errorMessage, isVersionConflict } from "@/lib/errors"
import { followEventStream, isFinalRefusal } from "@/lib/event-stream"
import { queryKeys } from "@/lib/query-keys"
import { isExpired, subscribeSession } from "@/lib/session"
import { toast } from "@/lib/toast"
import type {
  QuotationClientInput,
  QuotationEditLock,
  QuotationItemRequestCreateInput,
  QuotationItemRequestUpdateInput,
  QuotationListParams,
  QuotationStatus,
} from "@/types/api"

// Counts, totals and recent lists change.
function invalidateQuotationDeps(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: queryKeys.quotations.all })
  qc.invalidateQueries({ queryKey: queryKeys.dashboard.all })
  qc.invalidateQueries({ queryKey: queryKeys.clients.all })
  qc.invalidateQueries({ queryKey: queryKeys.vendors.all })
  qc.invalidateQueries({ queryKey: queryKeys.items.all })
}

// Joins an in-flight refetch, never cancels.
function invalidateDraftDeps(qc: QueryClient) {
  const join = { cancelRefetch: false }
  qc.invalidateQueries({ queryKey: queryKeys.quotations.all }, join)
  qc.invalidateQueries({ queryKey: queryKeys.dashboard.all }, join)
  qc.invalidateQueries({ queryKey: queryKeys.vendors.all }, join)
  qc.invalidateQueries({ queryKey: queryKeys.items.all }, join)
}

export function useQuotations(params: QuotationListParams = {}) {
  return useQuery({
    queryKey: queryKeys.quotations.list(params as Record<string, unknown>),
    queryFn: () => quotationsApi.list(params),
    placeholderData: keepPreviousData,
  })
}

export function useQuotation(id: number | undefined) {
  return useQuery({
    queryKey: id ? queryKeys.quotations.detail(id) : queryKeys.quotations.all,
    queryFn: id !== undefined && id > 0 ? () => quotationsApi.get(id) : skipToken,
  })
}

export function useQuotationStats() {
  return useQuery({
    queryKey: queryKeys.quotations.stats(),
    queryFn: quotationsApi.stats,
  })
}

export function useCreateQuotation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: quotationsApi.create,
    onSuccess: () => invalidateQuotationDeps(qc),
    onError: (err) => toast.error(errorMessage(err, "Gagal menyimpan quotation.")),
  })
}

export function useChangeQuotationStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      status,
      rowVersion,
      note,
    }: {
      id: number
      status: QuotationStatus
      rowVersion: number
      note?: string
    }) =>
      status === "sent"
        ? quotationsApi.send(id, rowVersion, note)
        : quotationsApi.changeStatus(id, status, rowVersion, note),
    onSuccess: () => {
      invalidateQuotationDeps(qc)
      // Accepting creates a PO.
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
      qc.invalidateQueries({ queryKey: purchaseKeys.all })
      qc.invalidateQueries({ queryKey: profitKey })
    },
    onError: (err) => {
      // Reload what changed meanwhile.
      if (isVersionConflict(err)) invalidateQuotationDeps(qc)
      const msg = statusChangeToast(err)
      if (msg) toast.error(msg)
    },
  })
}

// Buat Revisi mutation.
export function useReviseQuotation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, rowVersion, note }: { id: number; rowVersion: number; note?: string }) =>
      quotationsApi.revise(id, rowVersion, note),
    onSuccess: () => invalidateQuotationDeps(qc),
    onError: (err) => {
      if (isVersionConflict(err)) {
        invalidateQuotationDeps(qc)
        toast.error(STALE_QUOTATION)
        return
      }
      toast.error(errorMessage(err, "Gagal membuat revisi quotation."))
    },
  })
}

export function useUpdateQuotationContact() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, contactId }: { id: number; contactId: number }) =>
      quotationsApi.updateQuotationContact(id, contactId),
    onSuccess: () => invalidateQuotationDeps(qc),
    onError: (err) => toast.error(errorMessage(err, "Gagal mengubah narahubung quotation.")),
  })
}

// The dialog shows refusals, no toast.
export function useChangeQuotationClient() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input: QuotationClientInput }) =>
      quotationsApi.changeClient(id, input),
    onSuccess: () => invalidateQuotationDeps(qc),
  })
}

export function useQuotationRevisions(id: number | undefined) {
  return useQuery({
    queryKey: id ? queryKeys.quotations.revisions(id) : queryKeys.quotations.all,
    queryFn: id !== undefined && id > 0 ? () => quotationsApi.listRevisions(id) : skipToken,
  })
}

export function useQuotationRequests(quotationId: number | undefined) {
  return useQuery({
    queryKey: quotationId ? queryKeys.quotations.requests(quotationId) : queryKeys.quotations.all,
    queryFn:
      quotationId !== undefined && quotationId > 0
        ? () => quotationsApi.listRequests(quotationId)
        : skipToken,
  })
}

type UpsertArgs =
  | { quotationId: number; requestId?: undefined; input: QuotationItemRequestCreateInput }
  | {
      quotationId: number
      requestId: number
      // The version the form was loaded at
      rowVersion: number
      input: QuotationItemRequestUpdateInput
    }

// Refusals still reload the stored requests.
export function useUpsertQuotationRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: UpsertArgs) => {
      if (args.requestId === undefined) {
        return quotationsApi.createRequest(args.quotationId, args.input)
      }
      return quotationsApi.updateRequest(
        args.quotationId,
        args.requestId,
        args.input,
        args.rowVersion,
      )
    },
    onSettled: (_data, _err, { quotationId }) => {
      qc.invalidateQueries({ queryKey: queryKeys.quotations.requests(quotationId) })
    },
  })
}

// Failures show in the card.
export function useDeleteQuotationRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ quotationId, requestId }: { quotationId: number; requestId: number }) =>
      quotationsApi.deleteRequest(quotationId, requestId),
    onSettled: (_data, _err, { quotationId }) => {
      qc.invalidateQueries({ queryKey: queryKeys.quotations.requests(quotationId) })
    },
  })
}

// PDF download, Indonesian toast.
export async function downloadQuotationPdf(id: number, quotationNo: string): Promise<void> {
  try {
    await quotationsApi.downloadPdfFile(id, quotationNo)
  } catch {
    toast.error("Gagal mengunduh PDF quotation. Coba lagi.")
  }
}

// XLSX export, Indonesian toast.
export async function exportQuotationsXlsx(params: QuotationListParams): Promise<void> {
  try {
    await quotationsApi.exportXlsx(params)
  } catch {
    toast.error("Gagal mengekspor daftar quotation. Coba lagi.")
  }
}

// Claim renewal period
export const LOCK_HEARTBEAT_MS = 30_000

// Expired claims send no notice, so reload.
export function useQuotationLive(
  id: number | undefined,
  locks: QuotationEditLock[] | undefined,
  meId: number | undefined,
) {
  const qc = useQueryClient()
  useEffect(() => {
    if (id === undefined) return
    const ctl = new AbortController()
    void followEventStream({
      open: (signal) => quotationsApi.openEvents(id, signal),
      onEvent: () => {
        qc.invalidateQueries({ queryKey: queryKeys.quotations.detail(id) })
        qc.invalidateQueries({ queryKey: queryKeys.quotations.requests(id) })
      },
      signal: ctl.signal,
    })
    return () => ctl.abort()
  }, [id, qc])

  const expiry = locks ? nextExpiry(locks, meId) : undefined
  useEffect(() => {
    if (id === undefined || expiry === undefined) return
    const timer = setTimeout(
      () => qc.invalidateQueries({ queryKey: queryKeys.quotations.detail(id) }),
      Math.max(expiry - Date.now(), 0) + 1000,
    )
    return () => clearTimeout(timer)
  }, [id, expiry, qc])
}

// Refused renewals drop, failed renewals retry.
export function useEditLocks(
  id: number | undefined,
  // Another user took the claim.
  onLost?: (part: string, err: unknown) => void,
) {
  const lost = useRef(onLost)
  lost.current = onLost
  const held = useRef(new Set<string>())
  const [heldParts, setHeldParts] = useState<ReadonlySet<string>>(() => new Set())
  const sync = useCallback(() => setHeldParts(new Set(held.current)), [])
  // Claims granted after leaving are freed.
  const active = useRef(false)

  const acquire = useCallback(
    async (part: string, opts: { quiet?: boolean } = {}): Promise<boolean> => {
      if (id === undefined) return false
      try {
        await quotationsApi.lockPart(id, part)
      } catch (err) {
        if (!opts.quiet) toast.error(errorMessage(err, "Bagian ini tidak dapat dibuka."))
        return false
      }
      if (!active.current) {
        void quotationsApi.unlockPart(id, part).catch(() => undefined)
        return false
      }
      held.current.add(part)
      sync()
      return true
    },
    [id, sync],
  )

  const release = useCallback(
    async (part: string): Promise<void> => {
      if (id === undefined || !held.current.delete(part)) return
      sync()
      // A failed release lapses on the server.
      await quotationsApi.unlockPart(id, part).catch(() => undefined)
    },
    [id, sync],
  )

  useEffect(() => {
    if (id === undefined) return
    const parts = held.current
    active.current = true
    const renew = () => {
      // Claims wait with the page.
      if (isExpired()) return
      for (const part of parts) {
        quotationsApi.lockPart(id, part, true).catch((err: unknown) => {
          // A failed request keeps the part.
          if (!isFinalRefusal(err)) return
          if (!parts.delete(part)) return
          sync()
          lost.current?.(part, err)
        })
      }
    }
    const timer = setInterval(renew, LOCK_HEARTBEAT_MS)
    // A resumed session claims at once.
    let wasExpired = isExpired()
    const stop = subscribeSession(() => {
      if (wasExpired) renew()
      wasExpired = isExpired()
    })
    // Leaving the page frees every part.
    const releaseAll = (keepalive: boolean) => {
      for (const part of parts) {
        void quotationsApi.unlockPart(id, part, keepalive).catch(() => undefined)
      }
      parts.clear()
    }
    const onPageHide = () => {
      releaseAll(true)
      sync()
    }
    window.addEventListener("pagehide", onPageHide)
    return () => {
      clearInterval(timer)
      stop()
      active.current = false
      window.removeEventListener("pagehide", onPageHide)
      releaseAll(false)
    }
  }, [id, sync])

  return { acquire, release, holds: (part: string) => heldParts.has(part) }
}

// Reloads either way, draft may have changed.
export function useLiveChange(id: number | undefined) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (change: () => Promise<unknown>) => change(),
    onError: (err) => toast.error(errorMessage(err, "Gagal menyimpan perubahan.")),
    onSettled: () => {
      if (id !== undefined) invalidateDraftDeps(qc)
    },
  })
}
