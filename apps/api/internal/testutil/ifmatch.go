package testutil

import (
	"context"
	"strconv"
	"testing"
)

// QuotationIfMatch is the quotation's current If-Match.
func QuotationIfMatch(t testing.TB, id int64) map[string]string {
	t.Helper()
	var v int32
	err := Pool(t).QueryRow(context.Background(),
		`SELECT row_version FROM quotations WHERE id = $1`, id).Scan(&v)
	if err != nil {
		// A missing quotation keeps any version.
		v = 1
	}
	return map[string]string{"If-Match": strconv.FormatInt(int64(v), 10)}
}
