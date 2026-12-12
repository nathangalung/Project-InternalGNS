package units

import (
	"context"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
)

// Repo reads units from the DB.
type Repo struct {
	db    db.Executor
	store queries.Store
}

func NewRepo(exec db.Executor, store queries.Store) *Repo {
	return &Repo{db: exec, store: store}
}

// ListAll returns every unit row.
func (r *Repo) ListAll(ctx context.Context) ([]Unit, error) {
	return db.All[Unit](ctx, r.db, r.store.Get("units.list_all"))
}
