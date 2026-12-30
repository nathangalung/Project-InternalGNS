package cashentries

import (
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestParseFilter_Account(t *testing.T) {
	t.Parallel()
	id := int64(1)
	for raw, want := range map[string]*int64{
		"1": &id, "0": nil, "-1": nil, "abc": nil, "": nil, "99999999999999999999": nil,
	} {
		assert.Equal(t, want, parseFilter(httptest.NewRequest("GET", "/?accountId="+raw, nil)).AccountID, raw)
	}
}
