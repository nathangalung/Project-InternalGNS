package dashboard

import (
	"context"
	"fmt"
	"net/http"
	"slices"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
)

// Task counts work waiting now.
type Task struct {
	Key   string `json:"key"`
	Count int64  `json:"count"`
	// Rupiah still open, bills only.
	Amount *string `json:"amount,omitempty"`
}

var (
	billRoles  = []string{roles.Superadmin, roles.Finance, roles.FinanceInput}
	headRoles  = []string{roles.Superadmin, roles.Finance}
	buyerRoles = []string{roles.Superadmin, roles.Operational, roles.OperationalInput}
)

// tasks lists the most urgent first.
var tasks = []struct {
	key, query string
	roles      []string
}{
	{"receivables_late", "dashboard.task_receivables_late", billRoles},
	{"payables_late", "dashboard.task_payables_late", headRoles},
	{"invoices_due_soon", "dashboard.task_invoices_due_soon", billRoles},
	{"invoices_awaiting", "dashboard.task_invoices_awaiting", headRoles},
	{"notas_late", "dashboard.task_notas_late", buyerRoles},
	{"lines_to_order", "dashboard.task_lines_to_order", buyerRoles},
	{"notas_without_file", "dashboard.task_notas_without_file", buyerRoles},
}

// Tasks counts what the role handles.
func (r *Repo) Tasks(ctx context.Context, role string) ([]Task, error) {
	out := []Task{}
	for _, def := range tasks {
		if !slices.Contains(def.roles, role) {
			continue
		}
		t := Task{Key: def.key}
		if err := r.db.QueryRow(ctx, r.store.Get(def.query)).Scan(&t.Count, &t.Amount); err != nil {
			return nil, fmt.Errorf("dashboard task %s: %w", def.key, err)
		}
		out = append(out, t)
	}
	return out, nil
}

// Tasks handles GET /dashboard/tasks.
func (h *Handler) Tasks(w http.ResponseWriter, r *http.Request) {
	out, err := h.repo.Tasks(r.Context(), deps.CurrentUserRole(r.Context()))
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}
