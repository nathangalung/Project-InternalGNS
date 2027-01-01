package ledger

import (
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

func TestPeriod_DefaultsToWholeMonth(t *testing.T) {
	t.Parallel()
	got := period(url.Values{}, time.Date(2028, 2, 10, 9, 0, 0, 0, time.UTC))
	assert.Equal(t, "2028-02-01", got.From.Format(time.DateOnly))
	assert.Equal(t, "2028-02-29", got.To.Format(time.DateOnly))
}

func TestLimit_AcceptsTheLastCharacter(t *testing.T) {
	t.Parallel()
	for n, want := range map[int]int{3: 0, 4: 1} {
		f := validate.Fields{}
		text := strings.Repeat("é", n)
		limit(f, "note", "Catatan", &text, 3)
		assert.Len(t, f, want)
	}
}

func TestBillConditions_SearchOnlyWhenTyped(t *testing.T) {
	t.Parallel()
	sql, _ := billConditions(BillFilter{}, "b", "b.no").Count("SELECT 1 FROM b")
	assert.NotContains(t, sql, "ILIKE")
	sql, args := billConditions(BillFilter{Q: "x"}, "b", "b.no", "b.name").Count("SELECT 1 FROM b")
	assert.Contains(t, sql, "(b.no ILIKE $1 OR b.name ILIKE $1)")
	assert.Equal(t, []any{"%x%"}, args)
}
