package migrations_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const vendorContactMigration = "00136_vendor_contact_columns.sql"

// Contact JSON becomes columns and back.
func TestMigration00136_VendorContactColumns(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	stamp := time.Date(2020, 1, 2, 3, 4, 5, 0, time.UTC)
	vendor := func(name string, contact, phone, email *string) int64 {
		var id int64
		require.NoError(t, tx.QueryRow(ctx, `
			INSERT INTO vendors (name, contact_name, phone, email, created_by, updated_at)
			VALUES ($1, $2, $3, $4, 1, $5) RETURNING id`, name, contact, phone, email, stamp).Scan(&id))
		return id
	}
	str := func(s string) *string { return &s }
	full := vendor("M136 Lengkap", str("Budi"), str("081234567890"), str("beli@toko.example"))
	bare := vendor("M136 Kosong", nil, nil, nil)
	po := func(no string) int64 {
		var id int64
		require.NoError(t, tx.QueryRow(ctx, `
			WITH q AS (
			  INSERT INTO quotations (quotation_no, company_client_id, company_client_name,
			                          discount_pct, product_total, total, total_discount, created_by, updated_by)
			  VALUES ($1, 1, 'PT Uji', 0, 1000, 1000, 0, 1, 1) RETURNING id)
			INSERT INTO purchase_orders (quotation_id, company_client_id, po_date, status, created_by, updated_by)
			SELECT q.id, 1, CURRENT_DATE, 'PENDING', 1, 1 FROM q
			RETURNING id`, "M136-"+no).Scan(&id))
		return id
	}
	oldPO := po("lama")

	_, err := tx.Exec(ctx, downSQL(t, vendorContactMigration))
	require.NoError(t, err)
	for _, tc := range []struct {
		name string
		id   int64
		want *string
	}{
		{"down rebuilds the object", full, str(`{"name": "Budi", "email": "beli@toko.example", "phone": "081234567890"}`)},
		{"down leaves none as NULL", bare, nil},
	} {
		var got *string
		require.NoError(t, tx.QueryRow(ctx, `SELECT contact_info::text FROM vendors WHERE id = $1`, tc.id).Scan(&got))
		assert.Equal(t, tc.want, got, tc.name)
	}

	// Messy JSON the up must clean.
	_, err = tx.Exec(ctx, `ALTER TABLE vendors DISABLE TRIGGER trg_vendors_updated_at`)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE vendors SET contact_info =
		'{"name":" Sari ","phone":" 0812 3456 789 ","email":"","whatsapp":"0899"}' WHERE id = $1`, bare)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `ALTER TABLE vendors ENABLE TRIGGER trg_vendors_updated_at`)
	require.NoError(t, err)

	_, err = tx.Exec(ctx, upSQL(t, vendorContactMigration))
	require.NoError(t, err)
	for _, tc := range []struct {
		name                 string
		id                   int64
		contact, phone, mail *string
	}{
		{"up keeps every field", full, str("Budi"), str("081234567890"), str("beli@toko.example")},
		{"up trims and drops blanks", bare, str("Sari"), str("0812 3456 789"), nil},
	} {
		var contact, phone, mail *string
		var updated time.Time
		require.NoError(t, tx.QueryRow(ctx, `SELECT contact_name, phone, email, updated_at FROM vendors WHERE id = $1`,
			tc.id).Scan(&contact, &phone, &mail, &updated))
		assert.Equal(t, tc.contact, contact, tc.name)
		assert.Equal(t, tc.phone, phone, tc.name)
		assert.Equal(t, tc.mail, mail, tc.name)
		assert.True(t, stamp.Equal(updated), "%s keeps updated_at", tc.name)
	}

	newPO := po("baru")
	for _, tc := range []struct {
		name  string
		id    int64
		gated bool
	}{
		{"older PO not gated", oldPO, false},
		{"new PO gated", newPO, true},
	} {
		var gated bool
		require.NoError(t, tx.QueryRow(ctx, `SELECT vendor_reach_gated FROM purchase_orders WHERE id = $1`,
			tc.id).Scan(&gated))
		assert.Equal(t, tc.gated, gated, tc.name)
	}
}
