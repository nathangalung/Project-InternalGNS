package testutil

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/countries"
	"github.com/nathangalung/internalgns/apps/api/internal/dashboard"
	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/units"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
	"github.com/nathangalung/internalgns/apps/api/internal/vendors"
)

// Store loads queries from disk.
func Store(t testing.TB) queries.Store {
	t.Helper()
	s, err := queries.Load()
	if err != nil {
		t.Fatalf("queries.Load: %v", err)
	}
	return s
}

// Inject user id into ctx.
func withUserID(userID int64) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			ctx := deps.WithUserID(req.Context(), userID)
			next.ServeHTTP(w, req.WithContext(ctx))
		})
	}
}

// Inject user role into ctx.
func withRole(role string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			ctx := deps.WithUserRole(req.Context(), role)
			next.ServeHTTP(w, req.WithContext(ctx))
		})
	}
}

// serve mounts routes for tests.
func serve(t testing.TB, d deps.Deps, mount func(chi.Router, deps.Deps), mw ...func(http.Handler) http.Handler) *httptest.Server {
	t.Helper()
	r := chi.NewRouter()
	r.Use(mw...)
	mount(r, d)
	srv := httptest.NewServer(r)
	t.Cleanup(srv.Close)
	return srv
}

// at mounts a route tree.
func at(path string, routes func(deps.Deps) chi.Router) func(chi.Router, deps.Deps) {
	return func(r chi.Router, d deps.Deps) { r.Mount(path, routes(d)) }
}

// dbDeps holds pool and queries.
func dbDeps(t testing.TB) deps.Deps {
	return deps.Deps{Pool: Pool(t), Queries: Store(t)}
}

// QuotationServer wires routes for ATDD.
func QuotationServer(t testing.TB, userID int64) *httptest.Server {
	t.Helper()
	return serve(t, dbDeps(t), func(r chi.Router, d deps.Deps) {
		r.Mount("/quotations", quotations.Routes(d))
		r.Mount("/items", items.Routes(d))
	}, withUserID(userID), withRole(roles.Superadmin))
}

// ClientsServer wires clients routes.
func ClientsServer(t testing.TB, userID int64) *httptest.Server {
	t.Helper()
	return serve(t, dbDeps(t), at("/clients", clients.Routes), withUserID(userID), withRole(roles.Superadmin))
}

// ItemsServer wires items routes.
func ItemsServer(t testing.TB, userID int64) *httptest.Server {
	t.Helper()
	return serve(t, dbDeps(t), at("/items", items.Routes), withUserID(userID), withRole(roles.Superadmin))
}

// VendorsServer wires vendors routes.
func VendorsServer(t testing.TB, userID int64) *httptest.Server {
	t.Helper()
	return serve(t, dbDeps(t), at("/vendors", vendors.Routes), withUserID(userID), withRole(roles.Superadmin))
}

// UnitsServer wires units routes.
func UnitsServer(t testing.TB) *httptest.Server {
	t.Helper()
	return serve(t, dbDeps(t), at("/units", units.Routes))
}

// CountriesServer wires countries routes.
func CountriesServer(t testing.TB) *httptest.Server {
	t.Helper()
	return serve(t, dbDeps(t), at("/countries", countries.Routes))
}

// DashboardServer wires dashboard routes.
func DashboardServer(t testing.TB) *httptest.Server {
	return DashboardServerAs(t, "superadmin")
}

// DashboardServerAs wires dashboard as role.
func DashboardServerAs(t testing.TB, role string) *httptest.Server {
	t.Helper()
	return serve(t, dbDeps(t), at("/dashboard", dashboard.Routes), withRole(role))
}

// StoredObjects finds every object.
type StoredObjects struct{}

// ObjectExists always finds it.
func (StoredObjects) ObjectExists(context.Context, string, string) (bool, error) {
	return true, nil
}

// PurchaseOrdersServer wires PO routes.
func PurchaseOrdersServer(t testing.TB, userID int64) *httptest.Server {
	t.Helper()
	d := dbDeps(t)
	d.Objects = StoredObjects{}
	return serve(t, d, at("/purchase-orders", purchaseorders.Routes), withUserID(userID), withRole(roles.Superadmin))
}

// InvoicesServer wires invoice routes.
func InvoicesServer(t testing.TB, userID int64) *httptest.Server {
	t.Helper()
	return serve(t, dbDeps(t), at("/invoices", invoices.Routes), withUserID(userID), withRole(roles.Superadmin))
}

// UsersServer wires user routes.
func UsersServer(t testing.TB, userID int64) *httptest.Server {
	t.Helper()
	return serve(t, dbDeps(t), at("/users", users.Routes), withUserID(userID), withRole(roles.Superadmin))
}

// FullServer wires the document routes.
func FullServer(t testing.TB, userID int64) *httptest.Server {
	return FullServerAs(t, userID, roles.Superadmin)
}

// FullServerAs wires them as role.
func FullServerAs(t testing.TB, userID int64, role string) *httptest.Server {
	t.Helper()
	plain := dbDeps(t)
	d := plain
	d.Objects = StoredObjects{}
	return serve(t, d, func(r chi.Router, d deps.Deps) {
		r.Mount("/quotations", quotations.Routes(d))
		r.Mount("/purchase-orders", purchaseorders.Routes(d))
		r.Mount("/invoices", invoices.Routes(d))
		r.Mount("/items", items.Routes(plain))
		r.Mount("/vendors", vendors.Routes(d))
		r.Mount("/clients", clients.Routes(d))
	}, withUserID(userID), withRole(role))
}

// FaultyServer mounts routes against FakeExec.
func FaultyServer(t testing.TB, userID int64, mount func(chi.Router, deps.Deps)) *httptest.Server {
	t.Helper()
	d := deps.Deps{Pool: FakeExec{}, Queries: Store(t)}
	return serve(t, d, mount, withUserID(userID), withRole(roles.Superadmin))
}

// ErrNotTestDatabase blocks a destructive reset.
var ErrNotTestDatabase = errors.New("refusing to truncate a non-test database")

// requireTestDatabase asks the connection its database.
func requireTestDatabase(ctx context.Context, exec quotations.Executor) error {
	var name string
	if err := exec.QueryRow(ctx, `SELECT current_database()`).Scan(&name); err != nil {
		return fmt.Errorf("current database: %w", err)
	}
	if !isTestDatabaseName(name) {
		return fmt.Errorf("%w: %q", ErrNotTestDatabase, name)
	}
	return nil
}

// ResetQuotationDomain truncates quotation* rows.
func ResetQuotationDomain(ctx context.Context, exec quotations.Executor) error {
	return truncate(ctx, exec, "quotation_status_history", "quotation_items", "quotations")
}

// ResetCommercialDomain truncates quotation/PO/invoice rows.
func ResetCommercialDomain(ctx context.Context, exec quotations.Executor) error {
	return truncate(ctx, exec, "stock_movements", "purchase_return_notes", "purchase_returns", "purchase_lines", "purchase_status_history", "purchases",
		"invoice_items", "invoices", "purchase_order_items", "purchase_orders",
		"quotation_status_history", "quotation_items", "quotations")
}

// truncate empties test database tables.
func truncate(ctx context.Context, exec quotations.Executor, tables ...string) error {
	if err := requireTestDatabase(ctx, exec); err != nil {
		return err
	}
	for _, table := range tables {
		if _, err := exec.Exec(ctx, "TRUNCATE TABLE "+table+" RESTART IDENTITY CASCADE"); err != nil {
			return err
		}
	}
	return nil
}
