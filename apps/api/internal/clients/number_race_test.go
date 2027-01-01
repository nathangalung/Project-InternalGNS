package clients_test

import (
	"context"
	"fmt"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// An in-flight typed number blocks a create.
func TestRepo_Create_RacesTypedNumber(t *testing.T) {
	tests := []struct {
		name    string
		typed   bool // the racer types the same number
		wantErr error
	}{
		{"blank number retries", false, nil},
		{"typed number stays refused", true, clients.ErrNumberInvalid},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ctx := context.Background()
			pool := testutil.Pool(t)
			cleaner := testutil.NewCleaner(t)

			// The next drawn number, rewound for the racer.
			var number string
			require.NoError(t, pool.QueryRow(ctx, `SELECT fn_next_client_number()`).Scan(&number))
			n, err := strconv.Atoi(number)
			require.NoError(t, err)
			_, err = pool.Exec(ctx, `SELECT setval('company_client_number_seq', $1, false)`, n)
			require.NoError(t, err)

			holder, err := pool.Begin(ctx)
			require.NoError(t, err)
			defer func() { _ = holder.Rollback(ctx) }()
			var heldID int64
			require.NoError(t, holder.QueryRow(ctx, `
				INSERT INTO company_client (number, name, country_code, created_by, updated_by)
				VALUES ($1, $2, 'IDN', $3, $3) RETURNING id`,
				number, fmt.Sprintf("PT Ketik %d", time.Now().UnixNano()), seedUserID).Scan(&heldID))
			cleaner.Client(heldID)

			req := clients.CreateClientRequest{Name: fmt.Sprintf("PT Kosong %d", time.Now().UnixNano())}
			if tt.typed {
				req.Number = &number
			}
			type result struct {
				c   clients.Client
				err error
			}
			done := make(chan result, 1)
			go func() {
				c, err := clients.NewRepo(pool, testutil.Store(t)).Create(ctx, req, seedUserID)
				done <- result{c, err}
			}()

			// Commit only once the create waits.
			require.Eventually(t, func() bool {
				var waiting bool
				_ = pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted)`).Scan(&waiting)
				return waiting
			}, 5*time.Second, 10*time.Millisecond)
			require.NoError(t, holder.Commit(ctx))

			got := <-done
			if tt.wantErr != nil {
				require.ErrorIs(t, got.err, tt.wantErr)
				return
			}
			require.NoError(t, got.err)
			cleaner.Client(got.c.ID)
			require.NotNil(t, got.c.Number)
			assert.Regexp(t, clientNumberPattern, *got.c.Number)
			assert.NotEqual(t, number, *got.c.Number)
		})
	}
}
