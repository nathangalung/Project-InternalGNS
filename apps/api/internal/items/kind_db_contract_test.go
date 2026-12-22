package items_test

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Database side matches the shared table.
func TestKindContract_Database(t *testing.T) {
	raw, err := os.ReadFile("testdata/item_kinds.json")
	require.NoError(t, err)
	var tb struct {
		Default string `json:"default"`
		Kinds   []struct {
			Value string `json:"value"`
		} `json:"kinds"`
		Refused []string `json:"refused"`
	}
	require.NoError(t, json.Unmarshal(raw, &tb))

	ctx, tx := testutil.BeginTx(t)
	var def string
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO items (name, created_by, updated_by) VALUES ('Kontrak Jenis', 1, 1)
		RETURNING kind`).Scan(&def))
	assert.Equal(t, tb.Default, def)
	try := func(kind string) error {
		_, err := tx.Exec(ctx, `SAVEPOINT k`)
		require.NoError(t, err)
		_, err = tx.Exec(ctx, `UPDATE items SET kind = $1 WHERE name = 'Kontrak Jenis'`, kind)
		_, rb := tx.Exec(ctx, `ROLLBACK TO SAVEPOINT k`)
		require.NoError(t, rb)
		return err
	}
	for _, k := range tb.Kinds {
		assert.NoError(t, try(k.Value), k.Value)
	}
	for _, bad := range tb.Refused {
		assert.Error(t, try(bad), "%q", bad)
	}
}
