import type * as G from "./generated"

// Wire types from Go DTOs.

export type {
  AddVendorToItemInput,
  BankAccountInput,
  BankAccountRow,
  BillAging,
  BillState,
  CashDirection,
  CashEntryInput,
  CashEntryRow,
  CashEntryValues,
  CashHistoryAction,
  CashHistoryEntry,
  CashSummary,
  ChangeInvoiceStatusInput,
  ChangeOwnPasswordInput,
  ChangeUserPasswordInput,
  ClientRow,
  ClientSearchHit,
  ContactRow,
  CoretaxRefusal,
  CoretaxRefusalProblem,
  CoretaxRefusalReason,
  CountryRow,
  CreateClientInput,
  CreateContactInput,
  CreateItemInput,
  CreateUserInput,
  CreateVendorInput,
  DashboardBillRow,
  DashboardBills,
  DashboardCashOutlook,
  DashboardFindingRecord,
  DashboardFindings,
  DashboardRankingRow,
  DashboardStatusCount,
  DashboardSummary,
  DashboardTask,
  DashboardTimeseriesPoint,
  DiscountStep,
  InvoiceBackendRow,
  InvoiceBackendStatus,
  InvoiceDatesSaved,
  InvoiceDescriptionsSaved,
  InvoiceItemRow,
  InvoiceLineDescriptionInput,
  InvoicePaymentInput,
  InvoiceRecipientSaved,
  InvoiceRoundingInput,
  InvoiceStatusEvent,
  InvoiceSummary,
  InvoiceTransition,
  ItemGallery,
  ItemImage,
  ItemImpaHolder,
  ItemImpaTakenProblem,
  ItemPriceHistoryRow,
  ItemRow,
  ItemStockHint,
  ItemVendorRow,
  LineRecommendation,
  LoginInput,
  LoginResponse,
  MatchRowInput,
  MatchRowResult,
  MatchRowsInput,
  MatchRowsResponse,
  MeUser,
  MoveToStockInput,
  ObjectKeyInput,
  OpeningInvoiceInput,
  PayableRow,
  PaymentRow,
  PoBackendStatus,
  PoCancelDeliveredInput,
  PoCancelReturn,
  PoClientInput,
  PoCompletenessIssue,
  PoCostSource,
  PoCoverage,
  PoDeliveryNoteInput,
  PoDeliveryNoteLineInput,
  PoDeliveryNoteNumber,
  PoDetailsInput,
  PoFileInput,
  PoIncompleteProblem,
  PoIssueKind,
  PoItemInput,
  PoLineCoverage,
  PoMonitorRow,
  PoProfit,
  PoProgressRow,
  PoProgressState,
  PoReadiness,
  PoRowStatus,
  PoSaved,
  PoStatusEvent,
  PoStatusInput,
  PoTransition,
  PoUpdateItemsInput,
  PresignDownload,
  PresignFileDownload,
  PresignUpload,
  ProblemDetail,
  ProfitReportRow,
  ProfitReportSummary,
  PurchaseHistoryEntry,
  PurchaseInput,
  PurchaseLineInput,
  PurchaseLineRow,
  PurchaseNeedRow,
  PurchaseOrderItemRow,
  PurchaseOrderRow,
  PurchasePaymentInput,
  PurchaseReturnRow,
  PurchaseRow,
  PurchaseStatus,
  PurchaseStatusInput,
  PurchaseTaxInput,
  QuotationAddLinesInput,
  QuotationClientInput,
  QuotationContactInput,
  QuotationCreated,
  QuotationCreateInput,
  QuotationDetail,
  QuotationEditLock,
  QuotationHeaderInput,
  QuotationItemInput,
  QuotationItemRow,
  QuotationLineCheckInput,
  QuotationLineMoveInput,
  QuotationLineOfferInput,
  QuotationLinesAdded,
  QuotationListRow,
  QuotationLockGranted,
  QuotationLockInput,
  QuotationReviseInput,
  QuotationRevisionRow,
  QuotationRfqRows,
  QuotationSendInput,
  QuotationStatus,
  QuotationStatusCount,
  QuotationStatusEvent,
  QuotationStatusInput,
  QuotationTransition,
  ReceivableRow,
  RenameItemInput,
  ReturnNoteInput,
  Role,
  StockAdjustInput,
  StockBalance,
  StockMovement,
  StockOpeningInput,
  StockSummary,
  StockTakeInput,
  TaxDocumentRow,
  TaxKind,
  TaxRecap,
  UnitRow,
  UpdateClientInput,
  UpdateContactInput,
  UpdateInvoiceDatesInput,
  UpdateInvoiceRecipientInput,
  UpdateItemInput,
  UpdateUserInput,
  UpdateVendorInput,
  UserRow,
  VendorItemRow,
  VendorRow,
  WithholdingSlipInput,
} from "./generated"

// Replaces plain-string fields.
type Narrow<T, N> = Omit<T, keyof N> & N

export type RefreshResponse = G.LoginResponse

// Tier labels from items/search_ranking.go.
export type ItemSearchTier =
  "ITEM_AUTO" | "VENDOR_OFFER" | "ITEM_SUGGESTED" | "REQUEST_HISTORY" | "ITEM_FUZZY"

export type ItemSearchHit = Narrow<
  G.ItemSearchHit,
  { tier: ItemSearchTier; tiers: ItemSearchTier[] }
>

export type ItemSearchResponse = Narrow<G.ItemSearchResponse, { hits: ItemSearchHit[] }>

// Request log values.
export type QuotationMatchStatus = "pending" | "matched" | "substituted" | "unavailable"
export type QuotationRequestSource = "manual" | "ocr" | "import"

type RequestKinds = { matchStatus: QuotationMatchStatus; sourceType: QuotationRequestSource }

export type QuotationItemRequestRow = Narrow<G.QuotationItemRequestRow, RequestKinds>

export type QuotationItemRequestCreateInput = Narrow<
  G.QuotationItemRequestCreateInput,
  Partial<RequestKinds>
>

export type QuotationItemRequestUpdateInput = Narrow<
  G.QuotationItemRequestUpdateInput,
  RequestKinds
>

// Query-only types.
export type QuotationSortKey =
  "quotationNo" | "version" | "createdAt" | "client" | "totalCost" | "grandTotal" | "status"

export type QuotationListParams = {
  q?: string
  statuses?: G.QuotationStatus[]
  dateFrom?: string
  dateTo?: string
  minTotal?: string
  maxTotal?: string
  sortBy?: QuotationSortKey
  sortDir?: "asc" | "desc"
  limit?: number
  offset?: number
}

export type DashboardMetric =
  "quotation" | "sales" | "invoice" | "revenue" | "expenses" | "profit" | "profit_delivered" | "ppn"

export type DashboardRankingSubject = "goods" | "service" | "client" | "vendor"

// Newest quotations of a record.
type QuotationStatusField = { status: G.QuotationStatus }

export type ItemQuotationRow = Narrow<G.ItemQuotationRow, QuotationStatusField>
export type VendorQuotationRow = Narrow<G.VendorQuotationRow, QuotationStatusField>
export type ClientQuotationRow = Narrow<G.ClientQuotationRow, QuotationStatusField>

// Old bills have no detail page.
export type InvoiceDetail = G.InvoiceDetail & { quotationId: number; quotationNo: string }
