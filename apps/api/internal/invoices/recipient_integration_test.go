package invoices_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// newContact adds an active contact to a client.
func newContact(t *testing.T, tx pgx.Tx, clientID int64, name string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, tx.QueryRow(context.Background(), `INSERT INTO company_contacts
		(company_id, name, email, phone, country_code, created_by, updated_by)
		VALUES ($1, $2::text, lower(replace($2::text, ' ', '.')) || '@contoh.test', '81200001111', 'IDN', 1, 1)
		RETURNING id`, clientID, name).Scan(&id))
	return id
}

// otherClient adds a second client.
func otherClient(t *testing.T, tx pgx.Tx) int64 {
	t.Helper()
	var id int64
	require.NoError(t, tx.QueryRow(context.Background(), `INSERT INTO company_client
		(name, email, created_by, updated_by) VALUES ('PT Lain Sekali', 'lain@contoh.test', 1, 1)
		RETURNING id`).Scan(&id))
	return id
}

// setClientEmail sets the seed client's email.
func setClientEmail(t *testing.T, tx pgx.Tx, email string) {
	t.Helper()
	_, err := tx.Exec(context.Background(),
		`UPDATE company_client SET email = NULLIF($2, '') WHERE id = $1`, seedCompanyID, email)
	require.NoError(t, err)
}

// detail reads the invoice detail.
func detail(t *testing.T, tx pgx.Tx, invID int64) invoices.InvoiceDetail {
	t.Helper()
	det, err := invoices.NewRepo(tx, testutil.Store(t)).GetDetail(context.Background(), invID)
	require.NoError(t, err)
	return det
}

// patchRecipient sends one change as role.
func patchRecipient(t *testing.T, tx pgx.Tx, role string, invID int64, ifMatch string, body any) (int, httperr.Error) {
	t.Helper()
	srv := roleServer(t, tx, role)
	raw, err := json.Marshal(body)
	require.NoError(t, err)
	req, err := http.NewRequest(http.MethodPatch,
		fmt.Sprintf("%s/invoices/%d/contact", srv.URL, invID), bytes.NewReader(raw))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	if ifMatch != "" {
		req.Header.Set("If-Match", ifMatch)
	}
	res, err := srv.Client().Do(req)
	require.NoError(t, err)
	defer res.Body.Close()
	var e httperr.Error
	if res.StatusCode != http.StatusOK {
		require.NoError(t, json.NewDecoder(res.Body).Decode(&e))
	}
	return res.StatusCode, e
}

// A new invoice takes the PO's contact.
func TestRecipient_NewInvoiceTakesPOContact(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	qid, _ := deliveredPOWithVessel(t, tx)
	det, err := invoices.NewRepo(tx, testutil.Store(t)).GetDetailByQuotation(ctx, qid)
	require.NoError(t, err)
	require.NotNil(t, det.ContactID)
	assert.Equal(t, int64(1), *det.ContactID)
	assert.False(t, det.BillToCompany)

	// A deactivated contact still reads by id.
	_, err = tx.Exec(ctx, `UPDATE company_contacts SET is_active = FALSE WHERE id = 1`)
	require.NoError(t, err)
	again := detail(t, tx, det.ID)
	require.NotNil(t, again.ContactName)
	assert.Equal(t, *det.ContactName, *again.ContactName)
}

// No contact: the company with an email, else none.
func TestRecipient_NoContactDefault(t *testing.T) {
	for _, tc := range []struct {
		name, email string
		company     bool
	}{
		{"client email", "tagihan@contoh.test", true},
		{"no client email", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, tx := testutil.BeginTx(t)
			setClientEmail(t, tx, tc.email)
			newContact(t, tx, seedCompanyID, "Orang Lain")
			_, _, invID := deliveredPOWithInvoice(t, tx)
			det := detail(t, tx, invID)
			assert.Nil(t, det.ContactID, "never another person")
			assert.Nil(t, det.ContactName)
			assert.Equal(t, tc.company, det.BillToCompany)
			if tc.company {
				require.NotNil(t, det.ContactEmail)
				assert.Equal(t, tc.email, *det.ContactEmail)
			} else {
				assert.Nil(t, det.ContactEmail)
			}
		})
	}
}

// A Pengganti keeps the cancelled invoice's choice.
func TestRecipient_PenggantiKeepsChoice(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	setClientEmail(t, tx, "tagihan@contoh.test")
	_, _, oldID := deliveredPOWithInvoice(t, tx)
	repo := invoices.NewRepo(tx, testutil.Store(t))
	_, err := tx.Exec(ctx, `SELECT fn_invoice_update_recipient($1, NULL, NULL, TRUE, 1)`, oldID)
	require.NoError(t, err)
	require.NoError(t, repo.ChangeStatus(ctx, oldID, move(invoices.StatusCancelled), seedUserID))

	next, err := repo.Replace(ctx, oldID, seedUserID)
	require.NoError(t, err)
	assert.True(t, next.BillToCompany)
	assert.Nil(t, next.ContactID, "the PO's contact does not win")
}

// Ganti Penerima sets, keeps the status, writes history.
func TestHandler_UpdateRecipient_RoundTrip(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	setClientEmail(t, tx, "tagihan@contoh.test")
	_, _, invID := deliveredPOWithInvoice(t, tx)
	repo := invoices.NewRepo(tx, testutil.Store(t))
	// Paid still changes: who to write to.
	require.NoError(t, repo.ChangeStatus(ctx, invID, move(invoices.StatusSent), seedUserID))
	require.NoError(t, repo.ChangeStatus(ctx, invID, move(invoices.StatusPaid), seedUserID))
	pic := newContact(t, tx, seedCompanyID, "Bu Tagih")

	steps := []struct {
		body    invoices.UpdateRecipientRequest
		note    string
		contact *int64
		company bool
	}{
		{invoices.UpdateRecipientRequest{ContactID: &pic}, "Penerima diganti menjadi Bu Tagih", &pic, false},
		{invoices.UpdateRecipientRequest{BillToCompany: true}, "Penerima diganti menjadi email perusahaan", nil, true},
		{invoices.UpdateRecipientRequest{}, "Penerima dikosongkan", nil, false},
	}
	for _, s := range steps {
		v := invoiceVersion(t, tx, invID)
		code, e := patchRecipient(t, tx, roles.Finance, invID, strconv.Itoa(int(v)), s.body)
		require.Equal(t, http.StatusOK, code, e.Detail)
		det := detail(t, tx, invID)
		assert.Equal(t, s.contact, det.ContactID)
		assert.Equal(t, s.company, det.BillToCompany)
		assert.Equal(t, invoices.StatusPaid, det.Status)
		require.NotEmpty(t, det.History)
		last := det.History[len(det.History)-1]
		assert.Equal(t, invoices.StatusPaid, last.FromStatus)
		assert.Equal(t, invoices.StatusPaid, last.ToStatus)
		require.NotNil(t, last.Note)
		assert.Equal(t, s.note, *last.Note)
	}

	// The same choice again changes nothing.
	v := invoiceVersion(t, tx, invID)
	count := len(detail(t, tx, invID).History)
	code, _ := patchRecipient(t, tx, roles.Superadmin, invID, strconv.Itoa(int(v)), invoices.UpdateRecipientRequest{})
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, v, invoiceVersion(t, tx, invID))
	assert.Len(t, detail(t, tx, invID).History, count)
}

// Each refusal runs in its own transaction.
func TestHandler_UpdateRecipient_Refusals(t *testing.T) {
	const notOwn = "Narahubung tidak ditemukan, sudah nonaktif, atau bukan milik klien ini."
	tests := []struct {
		name      string
		role      string
		cancelled bool
		ifMatch   string
		body      func(own, inactive, foreign int64) invoices.UpdateRecipientRequest
		id        func(int64) int64
		code      int
		field     string
		detail    string
	}{
		{name: "finance input denied", role: roles.FinanceInput, ifMatch: "current", code: http.StatusForbidden},
		{name: "no If-Match", code: http.StatusBadRequest},
		{name: "malformed If-Match", ifMatch: "bad", code: http.StatusBadRequest},
		{name: "stale If-Match", ifMatch: "stale", code: http.StatusConflict},
		{name: "missing invoice", ifMatch: "current", id: func(int64) int64 { return 999999999 }, code: http.StatusNotFound},
		{name: "both chosen", ifMatch: "current", body: func(own, _, _ int64) invoices.UpdateRecipientRequest {
			return invoices.UpdateRecipientRequest{ContactID: &own, BillToCompany: true}
		}, code: http.StatusUnprocessableEntity, field: "contactId"},
		{name: "contact of another client", ifMatch: "current", body: func(_, _, f int64) invoices.UpdateRecipientRequest {
			return invoices.UpdateRecipientRequest{ContactID: &f}
		}, code: http.StatusUnprocessableEntity, field: "contactId", detail: notOwn},
		{name: "inactive contact", ifMatch: "current", body: func(_, in, _ int64) invoices.UpdateRecipientRequest {
			return invoices.UpdateRecipientRequest{ContactID: &in}
		}, code: http.StatusUnprocessableEntity, field: "contactId", detail: notOwn},
		{name: "cancelled", cancelled: true, ifMatch: "current", code: http.StatusConflict,
			detail: "Penerima invoice yang dibatalkan tidak dapat diganti."},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			_, _, invID := deliveredPOWithInvoice(t, tx)
			own := newContact(t, tx, seedCompanyID, "Pak Sendiri")
			inactive := newContact(t, tx, seedCompanyID, "Pak Lama")
			_, err := tx.Exec(ctx, `UPDATE company_contacts SET is_active = FALSE WHERE id = $1`, inactive)
			require.NoError(t, err)
			foreign := newContact(t, tx, otherClient(t, tx), "Pak Asing")
			if tc.cancelled {
				require.NoError(t, invoices.NewRepo(tx, testutil.Store(t)).
					ChangeStatus(ctx, invID, move(invoices.StatusCancelled), seedUserID))
			}
			v := strconv.Itoa(int(invoiceVersion(t, tx, invID)))
			ifMatch := map[string]string{"": "", "current": v, "stale": v + "5", "bad": "abc"}[tc.ifMatch]
			body := invoices.UpdateRecipientRequest{ContactID: &own}
			if tc.body != nil {
				body = tc.body(own, inactive, foreign)
			}
			target := invID
			if tc.id != nil {
				target = tc.id(invID)
			}
			role := roles.Superadmin
			if tc.role != "" {
				role = tc.role
			}

			code, e := patchRecipient(t, tx, role, target, ifMatch, body)
			assert.Equal(t, tc.code, code, e.Detail)
			if tc.field != "" {
				assert.Contains(t, e.Fields, tc.field)
			}
			if tc.detail != "" {
				assert.Equal(t, tc.detail, e.Detail)
			}
		})
	}
}

// Bad requests never reach the database.
func TestHandler_UpdateRecipient_BadRequest(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	srv := assetServer(t, tx)
	for _, tc := range []struct{ name, path, body string }{
		{"id not a number", "/invoices/abc/contact", `{}`},
		{"body not JSON", "/invoices/1/contact", `{`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req, err := http.NewRequest(http.MethodPatch, srv.URL+tc.path, strings.NewReader(tc.body))
			require.NoError(t, err)
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("If-Match", "1")
			res, err := srv.Client().Do(req)
			require.NoError(t, err)
			defer res.Body.Close()
			assert.Equal(t, http.StatusBadRequest, res.StatusCode)
		})
	}
}
