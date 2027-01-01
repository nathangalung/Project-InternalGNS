package invoices_test

import (
	"bytes"
	"io"
	"net/http"
	"testing"

	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/xuri/excelize/v2"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Sheet prints Terlambat, not the stored key.
func TestExportXLSX_EffectiveStatusLabel(t *testing.T) {
	cases := []struct {
		status  string
		dueDays int
		want    string
		late    string
		paid    string
	}{
		{"sent", -1, "Terlambat", "1", "1000"},
		{"sent", 5, "Dikirim", "", "0"},
		{"draft", 5, "Draf", "", ""},
	}
	for _, tc := range cases {
		t.Run(tc.want, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			_, _, invID := deliveredPOWithInvoice(t, tx)
			_, err := tx.Exec(ctx, `UPDATE invoices SET status = $2, due_date = CURRENT_DATE + $3::int WHERE id = $1`,
				invID, tc.status, tc.dueDays)
			require.NoError(t, err)
			inv, err := invoices.NewRepo(tx, testutil.Store(t)).GetByID(ctx, invID)
			require.NoError(t, err)
			// The reminder names the stored recipient.
			var contactID int64
			require.NoError(t, tx.QueryRow(ctx, `INSERT INTO company_contacts
				(company_id, name, email, phone, country_code, created_by, updated_by)
				VALUES ($1, 'Bu Pengingat', 'pengingat@contoh.test', '812345678', 'IDN', 1, 1)
				RETURNING id`, inv.CompanyClientID).Scan(&contactID))
			_, err = tx.Exec(ctx, `SELECT fn_invoice_update_recipient($1, NULL, $2, false, 1)`, invID, contactID)
			require.NoError(t, err)

			// A part payment leaves some.
			due := ""
			if tc.paid != "" {
				if tc.paid != "0" {
					_, err = tx.Exec(ctx, `INSERT INTO cash_entries
						(entry_date, direction, category, description, amount, account_id, invoice_id, created_by, updated_by)
						SELECT CURRENT_DATE, 'in', 'Pembayaran Invoice', 'Cicilan', $2::numeric, MIN(id), $1, 1, 1 FROM bank_accounts`, invID, tc.paid)
					require.NoError(t, err)
				}
				require.NoError(t, tx.QueryRow(ctx, `SELECT (total - $2::numeric)::text FROM invoices WHERE id = $1`,
					invID, tc.paid).Scan(&due))
			}

			srv := assetServer(t, tx)
			res, err := srv.Client().Get(srv.URL + "/invoices/export.xlsx?q=" + inv.InvoiceNo)
			require.NoError(t, err)
			defer res.Body.Close()
			require.Equal(t, http.StatusOK, res.StatusCode)
			raw, err := io.ReadAll(res.Body)
			require.NoError(t, err)
			f, err := excelize.OpenReader(bytes.NewReader(raw))
			require.NoError(t, err)
			rows, err := f.GetRows(f.GetSheetName(0), excelize.Options{RawCellValue: true})
			require.NoError(t, err)
			require.Len(t, rows, 2)
			assert.Equal(t, "Status", rows[0][5])
			assert.Equal(t, tc.want, rows[1][5])
			assert.Equal(t, []string{"Sisa Tagihan", "Hari Terlambat", "Penerima", "Email Penerima", "Telepon Penerima", "Email Klien"}, rows[0][7:13])
			got := append(rows[1], make([]string, 13)...)[7:12]
			if due != "" {
				due = decimal.RequireFromString(due).String()
			}
			assert.Equal(t, []string{due, tc.late, "Bu Pengingat", "pengingat@contoh.test", "812345678"}, got)
			if tc.late != "" {
				kind, err := f.GetCellType(f.GetSheetName(0), "I2")
				require.NoError(t, err)
				assert.NotContains(t, []excelize.CellType{excelize.CellTypeSharedString, excelize.CellTypeInlineString}, kind, "Hari Terlambat is a number")
			}
		})
	}
}
