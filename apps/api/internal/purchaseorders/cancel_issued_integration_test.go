package purchaseorders_test

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// canCancel reads whether the PO offers Dibatalkan.
func canCancel(t *testing.T, po purchaseorders.PurchaseOrder) bool {
	t.Helper()
	for _, m := range po.AllowedTransitions {
		if m.To == purchaseorders.StatusCancelled {
			return true
		}
	}
	return false
}

// An issued delivery note leaves the cancel to superadmin.
func TestHandler_CancelIssuedNote(t *testing.T) {
	cases := []struct {
		name   string
		issued bool
		role   string
		want   int
	}{
		{"operational cancels before the note", false, roles.Operational, http.StatusNoContent},
		{"operational is refused once issued", true, roles.Operational, http.StatusForbidden},
		{"superadmin cancels once issued", true, roles.Superadmin, http.StatusNoContent},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx, srv := txServer(t)
			_, poID := poAt(t, tx, purchaseorders.StatusOnProgress)
			repo := purchaseorders.NewRepo(tx, testutil.Store(t))
			if tc.issued {
				_, err := repo.IssueDeliveryNote(ctx, poID, seedUserID)
				require.NoError(t, err)
			}
			path := fmt.Sprintf("/purchase-orders/%d", poID)

			po := decodeMap[purchaseorders.PurchaseOrder](t, srv, path, tc.role)
			assert.Equal(t, tc.want == http.StatusNoContent, canCancel(t, po), "offered move")

			res := doJSONWithHeaders(t, srv, http.MethodPatch, path+"/status",
				purchaseorders.ChangeStatusRequest{Status: purchaseorders.StatusCancelled, Note: "Dibatalkan klien"},
				asRole(tc.role))
			defer res.Body.Close()
			require.Equal(t, tc.want, res.StatusCode)
			if tc.want == http.StatusForbidden {
				assert.Equal(t,
					"Surat jalan PO ini sudah terbit. Hanya Super Admin yang dapat membatalkannya.",
					readProblem(t, res).Detail)
			}

			after, err := repo.GetByID(ctx, poID)
			require.NoError(t, err)
			moved := tc.want == http.StatusNoContent
			assert.Equal(t, moved, after.Status == purchaseorders.StatusCancelled)
			if tc.issued {
				// The number stays as history.
				require.NotNil(t, after.DeliveryNoteNumber)
				assert.NotEmpty(t, *after.DeliveryNoteNumber)
			}
		})
	}
}
