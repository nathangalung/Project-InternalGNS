package countries

import (
	"context"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
)

type Repo struct {
	db    db.Executor
	store queries.Store
}

func NewRepo(exec db.Executor, store queries.Store) *Repo {
	return &Repo{db: exec, store: store}
}

// ListAll countries by name.
func (r *Repo) ListAll(ctx context.Context) ([]Country, error) {
	return db.All[Country](ctx, r.db, r.store.Get("countries.list_all"))
}
