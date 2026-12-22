package items

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// kindTable is testdata/item_kinds.json.
type kindTable struct {
	Message string `json:"message"`
	Default string `json:"default"`
	Kinds   []struct {
		Value    string `json:"value"`
		BilledAs string `json:"billedAs"`
	} `json:"kinds"`
	Refused []string `json:"refused"`
}

func readKinds(t *testing.T) kindTable {
	t.Helper()
	raw, err := os.ReadFile("testdata/item_kinds.json")
	require.NoError(t, err)
	var tb kindTable
	require.NoError(t, json.Unmarshal(raw, &tb))
	require.NotEmpty(t, tb.Kinds)
	return tb
}

// Go side matches the shared table.
func TestKindContract_Go(t *testing.T) {
	tb := readKinds(t)
	assert.Equal(t, msgKindInvalid, tb.Message)
	assert.Equal(t, KindGoods, tb.Default)
	got := make([]string, 0, len(tb.Kinds))
	for _, k := range tb.Kinds {
		got = append(got, k.Value)
		assert.Empty(t, kindError(&k.Value), k.Value)
	}
	assert.Equal(t, []string{KindGoods, KindService, KindDelivery}, got)
	for _, bad := range tb.Refused {
		assert.Equal(t, tb.Message, kindError(&bad), "%q", bad)
	}
	assert.Empty(t, kindError(nil), "absent kind is allowed")
}
