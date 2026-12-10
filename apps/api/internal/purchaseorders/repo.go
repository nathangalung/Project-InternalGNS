package purchaseorders

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
)

var (
	ErrNotFound          = errors.New("purchase order not found")
	ErrInvalidTransition = errors.New("invalid PO status transition")
	ErrLocked            = errors.New("purchase order locked")
	ErrVersionMismatch   = errors.New("purchase order version mismatch")
	ErrDuplicatePoNumber = errors.New("po_number already exists")
	ErrPoNumberRequired  = errors.New("po_number required once work started")
)

type Repo struct {
	db    db.Executor
	store queries.Store
}

func NewRepo(exec db.Executor, store queries.Store) *Repo {
	return &Repo{db: exec, store: store}
}

// poTotalExpr ranks a PO by its bill.
const poTotalExpr = "COALESCE(t.po_grand_total, 0)"

// sortable lists PO sort keys.
var sortable = listq.Whitelist{
	Default: "po_date",
	Columns: map[string]listq.Column{
		"poDate":     {Expr: "po.po_date", Dir: listq.Desc},
		"po_date":    {Expr: "po.po_date", Dir: listq.Desc},
		"createdAt":  {Expr: "po.created_at", Dir: listq.Desc},
		"created_at": {Expr: "po.created_at", Dir: listq.Desc},
		"total":      {Expr: poTotalExpr, Dir: listq.Desc},
		"poNumber":   {Expr: "po.po_number", Dir: listq.Desc},
		"po_number":  {Expr: "po.po_number", Dir: listq.Desc},
	},
}

// tiebreak keeps paging stable.
var tiebreak = listq.Column{Expr: "po.id", Dir: listq.Desc}

// List pages POs with total.
func (r *Repo) List(ctx context.Context, f ListFilter) (ListResult, error) {
	c := listq.New()
	if f.Q != "" {
		p := c.Arg(listq.Contains(f.Q))
		cond := "po.po_number ILIKE " + p + " OR cc.name ILIKE " + p
		// I/2026 never matches II/2026.
		if period, ok := listq.Period(f.Q); ok {
			pp := c.Arg(period)
			cond += " OR po.po_number ILIKE " + pp + " OR po.delivery_note_number ILIKE " + pp
		} else {
			cond += " OR q.quotation_no ILIKE " + p + " OR po.delivery_note_number ILIKE " + p +
				" OR po.legacy_dn_no ILIKE " + p
		}
		c.And("(" + cond + ")")
	}
	if len(f.Statuses) > 0 {
		p := c.Arg(f.Statuses)
		c.And("po.status = ANY(" + p + ")")
	}
	if f.DateFrom != nil {
		p := c.Arg(*f.DateFrom)
		c.And("po.po_date >= " + p)
	}
	if f.DateTo != nil {
		p := c.Arg(*f.DateTo)
		c.And("po.po_date <= " + p)
	}
	if f.MinTotal != nil {
		p := c.Arg(*f.MinTotal)
		c.And(poTotalExpr + " >= " + p + "::numeric")
	}
	if f.MaxTotal != nil {
		p := c.Arg(*f.MaxTotal)
		c.And(poTotalExpr + " <= " + p + "::numeric")
	}

	var out ListResult
	countSQL, countArgs := c.Count(r.store.Get("purchase_orders.list_count_base"))
	if err := r.db.QueryRow(ctx, countSQL, countArgs...).Scan(&out.Total); err != nil {
		return out, err
	}

	dataSQL, dataArgs := c.Data(
		r.store.Get("purchase_orders.list_base"),
		listq.OrderBy(sortable, f.SortBy, f.SortDir, tiebreak),
		listq.Page(f.Limit, f.Offset),
	)

	rows, err := r.db.Query(ctx, dataSQL, dataArgs...)
	if err != nil {
		return out, err
	}
	out.Rows, err = pgx.CollectRows(rows, pgx.RowToStructByName[PurchaseOrder])
	if out.Rows == nil {
		out.Rows = []PurchaseOrder{}
	}
	for i := range out.Rows {
		out.Rows[i].withTransitions()
	}
	return out, err
}

func (r *Repo) GetByID(ctx context.Context, id int64) (PurchaseOrder, error) {
	rows, err := r.db.Query(ctx, r.store.Get("purchase_orders.get_by_id"), id)
	if err != nil {
		return PurchaseOrder{}, err
	}
	po, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[PurchaseOrder])
	if errors.Is(err, pgx.ErrNoRows) {
		return PurchaseOrder{}, ErrNotFound
	}
	po.withTransitions()
	return po, err
}

func (r *Repo) GetByQuotation(ctx context.Context, quotationID int64) (PurchaseOrder, error) {
	rows, err := r.db.Query(ctx, r.store.Get("purchase_orders.get_by_quotation"), quotationID)
	if err != nil {
		return PurchaseOrder{}, err
	}
	po, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[PurchaseOrder])
	if errors.Is(err, pgx.ErrNoRows) {
		return PurchaseOrder{}, ErrNotFound
	}
	po.withTransitions()
	return po, err
}

// UpdateFile attaches the document, PENDING -> UPLOADED.
func (r *Repo) UpdateFile(ctx context.Context, id int64, req UpdateFileRequest, actorID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("purchase_orders.update_file"),
		id, req.FileName, req.FileSize, req.ObjectKey, actorID)
	return classifyPgErr(err)
}

// RemoveFile detaches the document, UPLOADED -> PENDING.
func (r *Repo) RemoveFile(ctx context.Context, id, actorID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("purchase_orders.remove_file"), id, actorID)
	return classifyPgErr(err)
}

// History is empty only for missing POs.
func (r *Repo) History(ctx context.Context, id int64) ([]StatusHistoryEntry, error) {
	rows, err := r.db.Query(ctx, r.store.Get("purchase_orders.status_history"), id)
	if err != nil {
		return nil, fmt.Errorf("query po history: %w", err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByName[StatusHistoryEntry])
	if err != nil {
		return nil, fmt.Errorf("scan po history: %w", err)
	}
	if len(out) == 0 {
		return nil, ErrNotFound
	}
	return out, nil
}

// UpdateNotes rewrites the internal note.
func (r *Repo) UpdateNotes(ctx context.Context, id int64, notes string, actorID int64, ifMatch *int32) error {
	_, err := r.db.Exec(ctx, r.store.Get("purchase_orders.update_notes"),
		id, ifMatch, notes, actorID)
	return classifyPgErr(err)
}

// UpdateDetails rewrites the PO number and date.
func (r *Repo) UpdateDetails(
	ctx context.Context, id int64, poNumber string, poDate time.Time, actorID int64, ifMatch *int32,
) error {
	_, err := r.db.Exec(ctx, r.store.Get("purchase_orders.update_details"),
		id, ifMatch, poNumber, poDate, actorID)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) {
			switch pgErr.Code {
			case db.SQLStateUniqueViolation:
				return ErrDuplicatePoNumber
			case db.SQLStateValidation:
				return &ruleError{kind: ErrPoNumberRequired, msg: pgErr.Message}
			}
		}
		return classifyPgErr(err)
	}
	return nil
}

// UpdateDeliveryNotes saves notes, returns row_version.
func (r *Repo) UpdateDeliveryNotes(
	ctx context.Context, id int64, notes []DeliveryNoteLineNote, actorID int64, ifMatch *int32,
) (int32, error) {
	payload, err := json.Marshal(notes)
	if err != nil {
		return 0, err
	}
	var v int32
	err = r.db.QueryRow(ctx, r.store.Get("purchase_orders.update_dn_notes"), id, ifMatch, payload, actorID).Scan(&v)
	if err != nil {
		return 0, classifyPgErr(err)
	}
	return v, nil
}

// ChangeClient moves the PO, returns row_version.
func (r *Repo) ChangeClient(
	ctx context.Context, id, clientID int64, contactID *int64, actorID int64, ifMatch *int32,
) (int32, error) {
	var v int32
	err := r.db.QueryRow(ctx, r.store.Get("purchase_orders.update_client"),
		id, ifMatch, clientID, contactID, actorID).Scan(&v)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == db.SQLStateUniqueViolation {
			return 0, ErrDuplicatePoNumber
		}
		return 0, classifyPgErr(err)
	}
	return v, nil
}

// ClientAddress reads "" for a client without.
func (r *Repo) ClientAddress(ctx context.Context, poID int64) (string, error) {
	var addr *string
	err := r.db.QueryRow(ctx, r.store.Get("purchase_orders.client_address"), poID).Scan(&addr)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil || addr == nil {
		return "", err
	}
	return *addr, nil
}

func (r *Repo) ListItems(ctx context.Context, poID int64) ([]PurchaseOrderItem, error) {
	rows, err := r.db.Query(ctx, r.store.Get("purchase_orders.list_items"), poID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByName[PurchaseOrderItem])
}

// Completeness lists blockers, share-locking the client.
func (r *Repo) Completeness(ctx context.Context, poID int64) ([]CompletenessIssue, error) {
	rows, err := r.db.Query(ctx, r.store.Get("purchase_orders.completeness_client"), poID)
	if err != nil {
		return nil, fmt.Errorf("query client completeness: %w", err)
	}
	gate, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[gateRow])
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("scan client completeness: %w", err)
	}

	vendorRows, err := r.db.Query(ctx, r.store.Get("purchase_orders.completeness_vendors"), poID)
	if err != nil {
		return nil, fmt.Errorf("query vendor completeness: %w", err)
	}
	vendors, err := pgx.CollectRows(vendorRows, pgx.RowToStructByName[VendorCompleteness])
	if err != nil {
		return nil, fmt.Errorf("scan vendor completeness: %w", err)
	}

	lineRows, err := r.db.Query(ctx, r.store.Get("purchase_orders.completeness_lines"), poID)
	if err != nil {
		return nil, fmt.Errorf("query line completeness: %w", err)
	}
	lines, err := pgx.CollectRows(lineRows, pgx.RowToStructByName[LineCompleteness])
	if err != nil {
		return nil, fmt.Errorf("scan line completeness: %w", err)
	}

	client := gate.ClientCompleteness
	issues := poNumberIssues(poID, gate.PoNumber)
	if missing := missingClientFields(client); len(missing) > 0 {
		issues = append(issues, recordIssue(KindClient, client.ID, client.Name, missing))
	}
	for _, v := range vendors {
		if missing := missingVendorFields(v); len(missing) > 0 {
			issues = append(issues, recordIssue(KindVendor, v.ID, v.Name, missing))
		}
	}
	issues = append(issues, shippingIssues(poID, lines)...)
	return append(issues, lineIssues(poID, lines)...), nil
}

// Readiness lists next-move blockers
func (r *Repo) Readiness(ctx context.Context, poID int64) ([]CompletenessIssue, error) {
	po, err := r.GetByID(ctx, poID)
	if err != nil {
		return nil, err
	}
	if po.Status != StatusUploaded && po.Status != StatusOnProgress {
		return []CompletenessIssue{}, nil
	}
	issues, err := r.Completeness(ctx, poID)
	if issues == nil && err == nil {
		issues = []CompletenessIssue{}
	}
	return issues, err
}

// errNoTx means the PO cannot be locked.
var errNoTx = errors.New("purchase orders: executor cannot begin a transaction")

// errGateRefused rolls back refusals.
var errGateRefused = errors.New("purchase order incomplete")

// ErrCancelIssued keeps an issued note's cancel.
var ErrCancelIssued = errors.New("cancelling a PO with an issued delivery note")

// lock locks the PO row, reading status and note.
func (r *Repo) lock(ctx context.Context, id int64) (Status, *string, error) {
	var from Status
	var dn *string
	err := r.db.QueryRow(ctx, r.store.Get("purchase_orders.lock_status"), id).Scan(&from, &dn)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil, ErrNotFound
	}
	if err != nil {
		return "", nil, fmt.Errorf("lock po: %w", err)
	}
	return from, dn, nil
}

// LockAndGate runs the gate under the PO lock.
func (r *Repo) LockAndGate(ctx context.Context, id int64) ([]CompletenessIssue, error) {
	if _, _, err := r.lock(ctx, id); err != nil {
		return nil, err
	}
	return r.Completeness(ctx, id)
}

// GatedTransition locks the PO, gates, then moves.
func (r *Repo) GatedTransition(
	ctx context.Context, id int64, status Status, note string, actorID int64, role string,
) ([]CompletenessIssue, error) {
	b, ok := r.db.(db.TxBeginner)
	if !ok {
		return nil, errNoTx
	}
	var issues []CompletenessIssue
	err := db.WithTx(ctx, b, func(tx pgx.Tx) error {
		q := &Repo{db: tx, store: r.store}
		from, dn, err := q.lock(ctx, id)
		if err != nil {
			return err
		}
		if !canMove(role, status, dnIssued(dn)) {
			return ErrCancelIssued
		}
		if gatedMove(from, status) {
			if issues, err = q.Completeness(ctx, id); err != nil {
				return err
			}
			if len(issues) > 0 {
				return errGateRefused
			}
		}
		return q.Transition(ctx, id, status, note, actorID)
	})
	if errors.Is(err, errGateRefused) {
		return issues, nil
	}
	return nil, err
}

// IssueDeliveryNote issues on first download, then reads.
func (r *Repo) IssueDeliveryNote(ctx context.Context, id, actorID int64) (string, error) {
	var dn string
	err := r.db.QueryRow(ctx, r.store.Get("purchase_orders.issue_delivery_note"), id, actorID).Scan(&dn)
	if err != nil {
		return "", classifyPgErr(err)
	}
	return dn, nil
}

// Transition moves and records history.
func (r *Repo) Transition(ctx context.Context, id int64, status Status, note string, actorID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("purchase_orders.change_status"),
		id, string(status), actorID, note)
	return classifyPgErr(err)
}

// ruleError carries a raise under a sentinel.
type ruleError struct {
	kind error
	msg  string
}

func (e *ruleError) Error() string { return e.msg }
func (e *ruleError) Unwrap() error { return e.kind }

// classifyPgErr maps ERRCODEs from migration 00046.
func classifyPgErr(err error) error {
	if err == nil {
		return nil
	}
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) {
		return err
	}
	switch pgErr.Code {
	case db.SQLStateVersionMismatch:
		return ErrVersionMismatch
	case db.SQLStateNotFound:
		return ErrNotFound
	// The message says which guard refused.
	case db.SQLStateInvalidTransition:
		return &ruleError{kind: ErrInvalidTransition, msg: pgErr.Message}
	case db.SQLStateBlockedByRelated:
		return &ruleError{kind: ErrLocked, msg: pgErr.Message}
	}
	return err
}

// UpdateItems replaces lines, returns row_version.
func (r *Repo) UpdateItems(
	ctx context.Context, id int64, req UpdateItemsRequest, actorID int64, ifMatch int32,
) (int32, error) {
	items := req.Items
	if items == nil {
		items = []UpdateItemsLine{}
	}
	payload, err := json.Marshal(items)
	if err != nil {
		return 0, err
	}

	var newVersion int32
	err = r.db.QueryRow(ctx, r.store.Get("purchase_orders.update_items_versioned"),
		id, ifMatch, actorID, req.DiscountPct, req.Notes,
		req.ShippingAddress, req.ShippingDays, req.ShippingCost, payload, req.ShippingPPN,
		req.PPNEnabled, req.PaymentTerms, req.ClientRefNo, req.DiscountSteps,
	).Scan(&newVersion)
	if err != nil {
		return 0, classifyPgErr(err)
	}
	return newVersion, nil
}
