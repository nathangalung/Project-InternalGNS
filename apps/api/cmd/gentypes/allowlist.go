package main

// API module import path.
const module = "github.com/nathangalung/internalgns/apps/api"

// entry maps one Go type to TS.
type entry struct {
	Go    string
	TS    string
	Input bool
}

// pkg is one allowlisted package.
type pkg struct {
	Path  string
	Types []entry
}

// allowlist names every wire type.
var allowlist = []pkg{
	{"internal/auth", []entry{
		{Go: "LoginRequest", TS: "LoginInput", Input: true},
		{Go: "LoginResponse", TS: "LoginResponse"},
		{Go: "MeUser", TS: "MeUser"},
		{Go: "ChangeOwnPasswordRequest", TS: "ChangeOwnPasswordInput", Input: true},
	}},
	{"internal/users", []entry{
		{Go: "Role", TS: "Role"},
		{Go: "User", TS: "UserRow"},
		{Go: "CreateUserRequest", TS: "CreateUserInput", Input: true},
		{Go: "UpdateUserRequest", TS: "UpdateUserInput", Input: true},
		{Go: "ChangePasswordRequest", TS: "ChangeUserPasswordInput", Input: true},
	}},
	{"internal/cashentries", []entry{
		{Go: "Direction", TS: "CashDirection"},
		{Go: "Entry", TS: "CashEntryRow"},
		{Go: "EntryInput", TS: "CashEntryInput", Input: true},
		{Go: "Summary", TS: "CashSummary"},
		{Go: "HistoryAction", TS: "CashHistoryAction"},
		{Go: "EntryValues", TS: "CashEntryValues"},
		{Go: "HistoryEntry", TS: "CashHistoryEntry"},
	}},
	{"internal/clients", []entry{
		{Go: "Client", TS: "ClientRow"},
		{Go: "Contact", TS: "ContactRow"},
		{Go: "ClientQuotation", TS: "ClientQuotationRow"},
		{Go: "SearchResult", TS: "ClientSearchHit"},
		{Go: "Summary", TS: "ClientSummary"},
		{Go: "CreateClientRequest", TS: "CreateClientInput", Input: true},
		{Go: "UpdateClientRequest", TS: "UpdateClientInput", Input: true},
		{Go: "CreateContactRequest", TS: "CreateContactInput", Input: true},
		{Go: "UpdateContactRequest", TS: "UpdateContactInput", Input: true},
	}},
	{"internal/countries", []entry{
		{Go: "Country", TS: "CountryRow"},
	}},
	{"internal/units", []entry{
		{Go: "Unit", TS: "UnitRow"},
	}},
	{"internal/vendors", []entry{
		{Go: "Vendor", TS: "VendorRow"},
		{Go: "ItemByVendor", TS: "VendorItemRow"},
		{Go: "VendorQuotation", TS: "VendorQuotationRow"},
		{Go: "CreateVendorRequest", TS: "CreateVendorInput", Input: true},
		{Go: "UpdateVendorRequest", TS: "UpdateVendorInput", Input: true},
	}},
	{"internal/items", []entry{
		{Go: "Item", TS: "ItemRow"},
		{Go: "VendorForItem", TS: "ItemVendorRow"},
		{Go: "PriceHistory", TS: "ItemPriceHistoryRow"},
		{Go: "CreateItemRequest", TS: "CreateItemInput", Input: true},
		{Go: "UpdateItemRequest", TS: "UpdateItemInput", Input: true},
		{Go: "RenameItemRequest", TS: "RenameItemInput", Input: true},
		{Go: "IMPAHolder", TS: "ItemImpaHolder"},
		{Go: "IMPATakenProblem", TS: "ItemImpaTakenProblem"},
		{Go: "AddVendorToItemRequest", TS: "AddVendorToItemInput", Input: true},
		{Go: "MatchedItemWithVendor", TS: "MatchedItemWithVendor"},
		{Go: "Recommendation", TS: "LineRecommendation"},
		{Go: "MatchRowInput", TS: "MatchRowInput", Input: true},
		{Go: "MatchRowResult", TS: "MatchRowResult"},
		{Go: "MatchRowsRequest", TS: "MatchRowsInput", Input: true},
		{Go: "MatchRowsResponse", TS: "MatchRowsResponse"},
		{Go: "AdvancedSearchHit", TS: "AdvancedSearchHit"},
		{Go: "AdvancedSearchResponse", TS: "AdvancedSearchResponse"},
		{Go: "ItemImage", TS: "ItemImage"},
		{Go: "ItemGallery", TS: "ItemGallery"},
		{Go: "ItemQuotation", TS: "ItemQuotationRow"},
	}},
	{"internal/quotations", []entry{
		{Go: "Status", TS: "QuotationStatus"},
		{Go: "Transition", TS: "QuotationTransition"},
		{Go: "Quotation", TS: "QuotationHeader"},
		{Go: "QuotationItem", TS: "QuotationItemRow"},
		{Go: "StatusHistoryEntry", TS: "QuotationStatusEvent"},
		{Go: "QuotationDetail", TS: "QuotationDetail"},
		{Go: "RevisionRow", TS: "QuotationRevisionRow"},
		{Go: "ListRow", TS: "QuotationListRow"},
		{Go: "StatusCount", TS: "QuotationStatusCount"},
		{Go: "CreateItem", TS: "QuotationItemInput", Input: true},
		{Go: "CreateRequest", TS: "QuotationCreateInput", Input: true},
		{Go: "UpdateRequest", TS: "QuotationUpdateInput", Input: true},
		{Go: "ChangeStatusRequest", TS: "QuotationStatusInput", Input: true},
		{Go: "SendRequest", TS: "QuotationSendInput", Input: true},
		{Go: "ReviseRequest", TS: "QuotationReviseInput", Input: true},
		{Go: "ChangeContactRequest", TS: "QuotationContactInput", Input: true},
		{Go: "ChangeClientRequest", TS: "QuotationClientInput", Input: true},
		{Go: "CreatedResponse", TS: "QuotationCreated"},
		{Go: "UpdatedResponse", TS: "QuotationSaved"},
		{Go: "ItemRequestRow", TS: "QuotationItemRequestRow"},
		{Go: "ItemRequestCreate", TS: "QuotationItemRequestCreateInput", Input: true},
		{Go: "ItemRequestUpdate", TS: "QuotationItemRequestUpdateInput", Input: true},
		{Go: "RFQRows", TS: "QuotationRfqRows"},
		{Go: "EditLock", TS: "QuotationEditLock"},
		{Go: "LockRequest", TS: "QuotationLockInput", Input: true},
		{Go: "LockResponse", TS: "QuotationLockGranted"},
		{Go: "AddLinesRequest", TS: "QuotationAddLinesInput", Input: true},
		{Go: "AddLinesResponse", TS: "QuotationLinesAdded"},
		{Go: "LineOfferRequest", TS: "QuotationLineOfferInput", Input: true},
		{Go: "LineCheckRequest", TS: "QuotationLineCheckInput", Input: true},
		{Go: "HeaderRequest", TS: "QuotationHeaderInput", Input: true},
	}},
	{"internal/purchaseorders", []entry{
		{Go: "Status", TS: "PoBackendStatus"},
		{Go: "Transition", TS: "PoTransition"},
		{Go: "PurchaseOrder", TS: "PurchaseOrderRow"},
		{Go: "PurchaseOrderItem", TS: "PurchaseOrderItemRow"},
		{Go: "StatusHistoryEntry", TS: "PoStatusEvent"},
		{Go: "ChangeStatusRequest", TS: "PoStatusInput", Input: true},
		{Go: "UpdateFileRequest", TS: "PoFileInput", Input: true},
		{Go: "UpdateNotesRequest", TS: "PoNotesInput", Input: true},
		{Go: "UpdateDetailsRequest", TS: "PoDetailsInput", Input: true},
		{Go: "ChangeClientRequest", TS: "PoClientInput", Input: true},
		{Go: "UpdateDeliveryNoteRequest", TS: "PoDeliveryNoteInput", Input: true},
		{Go: "DeliveryNoteLineNote", TS: "PoDeliveryNoteLineInput", Input: true},
		{Go: "UpdateItemsRequest", TS: "PoUpdateItemsInput", Input: true},
		{Go: "UpdateItemsLine", TS: "PoItemInput", Input: true},
		{Go: "UpdatedResponse", TS: "PoSaved"},
		{Go: "IssueKind", TS: "PoIssueKind"},
		{Go: "GapCode", TS: "PoGapCode"},
		{Go: "CompletenessGap", TS: "PoCompletenessGap"},
		{Go: "CompletenessIssue", TS: "PoCompletenessIssue"},
		{Go: "IncompleteProblem", TS: "PoIncompleteProblem"},
		{Go: "ReadinessResponse", TS: "PoReadiness"},
		{Go: "DeliveryNoteNumberResponse", TS: "PoDeliveryNoteNumber"},
	}},
	{"internal/invoices", []entry{
		{Go: "Status", TS: "InvoiceBackendStatus"},
		{Go: "Transition", TS: "InvoiceTransition"},
		{Go: "Invoice", TS: "InvoiceBackendRow"},
		{Go: "InvoiceDetail", TS: "InvoiceDetail"},
		{Go: "InvoiceItem", TS: "InvoiceItemRow"},
		{Go: "StatusHistoryEntry", TS: "InvoiceStatusEvent"},
		{Go: "Summary", TS: "InvoiceSummary"},
		{Go: "ChangeStatusRequest", TS: "ChangeInvoiceStatusInput", Input: true},
		{Go: "UpdateDatesRequest", TS: "UpdateInvoiceDatesInput", Input: true},
		{Go: "DatesUpdatedResponse", TS: "InvoiceDatesSaved"},
		{Go: "UpdateDescriptionsRequest", TS: "UpdateInvoiceDescriptionsInput", Input: true},
		{Go: "LineDescription", TS: "InvoiceLineDescriptionInput", Input: true},
		{Go: "DescriptionsUpdatedResponse", TS: "InvoiceDescriptionsSaved"},
		{Go: "UpdateRecipientRequest", TS: "UpdateInvoiceRecipientInput", Input: true},
		{Go: "RecipientUpdatedResponse", TS: "InvoiceRecipientSaved"},
		{Go: "CoretaxRefusal", TS: "CoretaxRefusal"},
		{Go: "RefusalReason", TS: "CoretaxRefusalReason"},
		{Go: "CoretaxRefusalProblem", TS: "CoretaxRefusalProblem"},
	}},
	{"internal/dashboard", []entry{
		{Go: "Summary", TS: "DashboardSummary"},
		{Go: "StatusCount", TS: "DashboardStatusCount"},
		{Go: "TimeseriesPoint", TS: "DashboardTimeseriesPoint"},
	}},
	{"internal/shared/assetproxy", []entry{
		{Go: "PresignUpload", TS: "PresignUpload"},
		{Go: "PresignDownload", TS: "PresignDownload"},
		{Go: "PresignFileDownload", TS: "PresignFileDownload"},
		{Go: "KeyRequest", TS: "ObjectKeyInput", Input: true},
	}},
	{"internal/shared/httperr", []entry{
		{Go: "Error", TS: "ProblemDetail"},
	}},
	{"internal/shared/live", []entry{
		{Go: "Event", TS: "QuotationLiveEvent"},
	}},
	{"internal/shared/validate", []entry{
		{Go: "DiscountKind", TS: "DiscountKind"},
		{Go: "DiscountStep", TS: "DiscountStep"},
	}},
}
