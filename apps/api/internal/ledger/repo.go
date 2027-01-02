package ledger

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
)

var (
	ErrNotFound        = errors.New("ledger row not found")
	ErrVersionMismatch = errors.New("ledger version mismatch")
)

type Repo struct {
	db    db.Executor
	store queries.Store
}

func NewRepo(pool db.Executor, store queries.Store) *Repo { return &Repo{db: pool, store: store} }

// mapErr names a stale version.
func mapErr(err error) error {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == db.SQLStateVersionMismatch {
		return ErrVersionMismatch
	}
	return err
}

// Accounts lists them, active first.
func (r *Repo) Accounts(ctx context.Context) ([]Account, error) {
	return db.All[Account](ctx, r.db, r.store.Get("ledger.accounts"))
}

// SaveAccount inserts, or replaces the version read.
func (r *Repo) SaveAccount(ctx context.Context, id *int64, ifMatch int32, in AccountInput, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("ledger.account_save"), id, ifMatch,
		in.Name, in.AccountNo, in.OpeningBalance, in.OpeningDate, in.IsActive, userID)
	return mapErr(err)
}

// exists returns ErrNotFound when missing.
func (r *Repo) exists(ctx context.Context, query string, id int64) error {
	var ok bool
	if err := r.db.QueryRow(ctx, r.store.Get(query), id).Scan(&ok); err != nil {
		return fmt.Errorf("%s: %w", query, err)
	}
	if !ok {
		return ErrNotFound
	}
	return nil
}

// billConditions renders a shared filter.
func billConditions(f BillFilter, alias, number string, texts ...string) *listq.Conditions {
	c := listq.New()
	if f.Q != "" {
		p := c.Arg(listq.Contains(f.Q))
		no := p
		// I/2026 never matches II/2026.
		if period, ok := listq.Period(f.Q); ok {
			no = c.Arg(period)
		}
		match := number + " ILIKE " + no
		for _, text := range texts {
			match += " OR " + text + " ILIKE " + p
		}
		c.And("(" + match + ")")
	}
	if len(f.States) > 0 {
		c.And(alias + ".state = ANY(" + c.Arg(f.States) + "::text[])")
	}
	if f.Late {
		c.And(alias + ".days_late > 0")
	}
	return c
}

// billOrder whitelists the sorts, oldest due first.
func billOrder(f BillFilter, alias, number, party, date, id string) listq.Order {
	return listq.OrderBy(listq.Whitelist{
		Default: "due",
		Columns: map[string]listq.Column{
			"due":    {Expr: alias + ".due_date", Dir: listq.Asc},
			"no":     {Expr: listq.DocNoOrder(alias + "." + number), Dir: listq.Desc},
			"amount": {Expr: alias + ".due", Dir: listq.Desc},
			"total":  {Expr: alias + ".total", Dir: listq.Desc},
			"party":  {Expr: alias + "." + party, Dir: listq.Asc},
			"date":   {Expr: alias + "." + date, Dir: listq.Desc},
			"state":  {Expr: listq.Rank(alias+".state", "unpaid", "partial", "over", "paid"), Dir: listq.Asc},
		},
	}, f.SortBy, f.SortDir, listq.Column{Expr: alias + "." + id, Dir: listq.Asc})
}

// page counts and reads a list.
func page[T any](ctx context.Context, r *Repo, countBase, listBase string, c *listq.Conditions, order listq.Order, f BillFilter) ([]T, int64, error) {
	var total int64
	countSQL, countArgs := c.Count(countBase)
	if err := r.db.QueryRow(ctx, countSQL, countArgs...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count bills: %w", err)
	}
	listSQL, listArgs := c.Select(listBase, order, listq.Page(f.Limit, f.Offset))
	out, err := db.All[T](ctx, r.db, listSQL, listArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("list bills: %w", err)
	}
	return out, total, nil
}

// Receivables pages unpaid invoices.
func (r *Repo) Receivables(ctx context.Context, f BillFilter) ([]Receivable, int64, error) {
	texts := []string{"r.client_name"}
	// Old numbers never match periods.
	if _, period := listq.Period(f.Q); !period {
		texts = append(texts, "(SELECT i.legacy_no FROM invoices i WHERE i.id = r.invoice_id)")
	}
	return page[Receivable](ctx, r, r.store.Get("ledger.receivables_count_base"),
		r.store.Get("ledger.receivables_base"), billConditions(f, "r", "r.invoice_no", texts...),
		billOrder(f, "r", "invoice_no", "client_name", "invoice_date", "invoice_id"), f)
}

// Payables pages notas by payment.
func (r *Repo) Payables(ctx context.Context, f BillFilter) ([]Payable, int64, error) {
	rows, total, err := page[Payable](ctx, r, r.store.Get("ledger.payables_count_base"), r.store.Get("ledger.payables_base"),
		billConditions(f, "p", "p.purchase_no", "p.receipt_no", "p.vendor_name"),
		billOrder(f, "p", "purchase_no", "vendor_name", "purchase_date", "purchase_id"), f)
	for i := range rows {
		rows[i].StatusLabel = purchases.StatusLabel(purchases.Status(rows[i].Status))
	}
	return rows, total, err
}

// ReceivableAging sums what clients owe.
func (r *Repo) ReceivableAging(ctx context.Context) (Aging, error) {
	return db.Single[Aging](ctx, r.db, ErrNotFound, r.store.Get("ledger.receivables_aging"))
}

// PayableAging sums what vendors are owed.
func (r *Repo) PayableAging(ctx context.Context) (Aging, error) {
	return db.Single[Aging](ctx, r.db, ErrNotFound, r.store.Get("ledger.payables_aging"))
}

// InvoicePayments lists an invoice's payments.
func (r *Repo) InvoicePayments(ctx context.Context, id int64) ([]Payment, error) {
	if err := r.exists(ctx, "ledger.invoice_exists", id); err != nil {
		return nil, err
	}
	return db.All[Payment](ctx, r.db, r.store.Get("ledger.payments"), id, nil)
}

// PurchasePayments lists a nota's payments.
func (r *Repo) PurchasePayments(ctx context.Context, id int64) ([]Payment, error) {
	if err := r.exists(ctx, "ledger.purchase_exists", id); err != nil {
		return nil, err
	}
	return db.All[Payment](ctx, r.db, r.store.Get("ledger.payments"), nil, id)
}

// PayInvoice records client money.
func (r *Repo) PayInvoice(ctx context.Context, id int64, ifMatch int32, in InvoicePaymentInput, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("ledger.invoice_pay"), id, ifMatch, in.AccountID, in.EntryDate,
		in.Amount, in.PphAmount, in.PphDocNo, in.PaymentProofKey, in.Note, userID)
	return mapErr(err)
}

// SetWithholdingSlip stores a payment's bukti potong.
func (r *Repo) SetWithholdingSlip(ctx context.Context, invoiceID, id int64, ifMatch int32, docNo *string, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("ledger.set_withholding_slip"), invoiceID, id, ifMatch, docNo, userID)
	return mapErr(err)
}

// PayPurchase records vendor money.
func (r *Repo) PayPurchase(ctx context.Context, id int64, ifMatch int32, in PurchasePaymentInput, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("ledger.purchase_pay"), id, ifMatch, in.AccountID, in.EntryDate,
		in.Direction, in.Amount, in.Note, userID)
	return mapErr(err)
}

// SetPurchaseTax stores a nota's faktur.
func (r *Repo) SetPurchaseTax(ctx context.Context, id int64, ifMatch int32, in PurchaseTaxInput, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("ledger.purchase_set_tax"), id, ifMatch, in.PpnAmount,
		in.TaxInvoiceNo, in.TaxInvoiceDate, userID)
	return mapErr(err)
}

// PurchaseReturns lists what went back.
func (r *Repo) PurchaseReturns(ctx context.Context, id int64) ([]PurchaseReturn, error) {
	if err := r.exists(ctx, "ledger.purchase_exists", id); err != nil {
		return nil, err
	}
	return db.All[PurchaseReturn](ctx, r.db, r.store.Get("ledger.purchase_returns"), id)
}

// SetReturnNote stores a return's nota retur.
func (r *Repo) SetReturnNote(ctx context.Context, id, poID int64, ifMatch int32, in ReturnNoteInput, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("ledger.purchase_set_return_note"), id, ifMatch, poID, in.PpnAmount,
		in.NoteNo, in.NoteDate, userID)
	return mapErr(err)
}

// TaxRecap totals a period and lists it.
func (r *Repo) TaxRecap(ctx context.Context, p Period) (TaxRecap, error) {
	from, to := p.From.Format(time.DateOnly), p.To.Format(time.DateOnly)
	out, err := db.Single[TaxRecap](ctx, r.db, ErrNotFound, r.store.Get("ledger.tax_summary"), from, to)
	if err != nil {
		return out, fmt.Errorf("tax summary: %w", err)
	}
	if out.Documents, err = db.All[TaxDocument](ctx, r.db, r.store.Get("ledger.tax_documents"), from, to); err != nil {
		return out, fmt.Errorf("tax documents: %w", err)
	}
	return out, nil
}
