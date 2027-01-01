package app

import (
	"context"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/auth"
	"github.com/nathangalung/internalgns/apps/api/internal/cashentries"
	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/countries"
	"github.com/nathangalung/internalgns/apps/api/internal/dashboard"
	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/ledger"
	"github.com/nathangalung/internalgns/apps/api/internal/profit"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/live"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/session"
	"github.com/nathangalung/internalgns/apps/api/internal/stock"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
	"github.com/nathangalung/internalgns/apps/api/internal/units"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
	"github.com/nathangalung/internalgns/apps/api/internal/vendors"
)

// RouterOption tunes NewRouter.
type RouterOption func(*routerOptions)

type routerOptions struct {
	live *live.Hub
}

// WithLive turns on the quotation event stream.
func WithLive(h *live.Hub) RouterOption {
	return func(o *routerOptions) { o.live = h }
}

func NewRouter(cfg Config, pool *pgxpool.Pool, store queries.Store, storageClient *storage.Client, opts ...RouterOption) *chi.Mux {
	var o routerOptions
	for _, opt := range opts {
		opt(&o)
	}
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(requestIDResponseMiddleware)
	r.Use(clientIP)
	r.Use(accessLogMiddleware)
	r.Use(recoverer)
	r.Use(requestTimeout(defaultRequestTimeout, renderRequestTimeout, uploadRequestTimeout))
	r.Use(securityHeadersMiddleware)
	r.Use(bodyLimitMiddleware(2 * 1024 * 1024))

	// Exact origin match, never cors AllowedOrigins.
	origins := session.NewOrigins(cfg.CORSAllowedOrigins)
	r.Use(cors.Handler(cors.Options{
		AllowOriginFunc:  origins.AllowFunc,
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type", "If-Match", "X-Request-Id", session.CSRFHeader},
		ExposedHeaders:   []string{"ETag", "Link", "Retry-After", "X-Request-Id", "X-Total-Count"},
		AllowCredentials: true,
		MaxAge:           300,
	}))

	r.Get("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	})

	// Readiness pings the database.
	r.Get("/readyz", func(w http.ResponseWriter, req *http.Request) {
		ctx, cancel := context.WithTimeout(req.Context(), 2*time.Second)
		defer cancel()
		if pool == nil || pool.Ping(ctx) != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"status":"unavailable"}`))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ready"}`))
	})

	// Only development loopback may drop Secure.
	cookies := session.Cookies{Development: cfg.Env == "development"}

	d := deps.Deps{
		Pool:          pool,
		Queries:       store,
		TemplatesRoot: cfg.TemplatesRoot,
		Pdf: deps.PdfSettings{
			SignerName:          cfg.PdfSignerName,
			QuotationSignerName: cfg.PdfQuotationSignerName,
			BankName:            cfg.PdfBankName,
			BankAccountNo:       cfg.PdfBankAccountNo,
			BankAccountName:     cfg.PdfBankAccountName,
			PaymentTerms:        cfg.PdfPaymentTerms,
		},
		Coretax: deps.CoretaxSettings{
			SellerTIN:   cfg.CoretaxSellerTIN,
			SellerIDTKU: cfg.CoretaxSellerIDTKU,
		},
		Storage: storageClient,
		Cookies: cookies,
		Live:    o.live,
	}
	// A nil client must stay nil interface.
	if storageClient != nil {
		d.Objects = storageClient
	}

	authSvc := auth.NewService(users.NewRepo(pool, store), cfg.JWTSecret, cfg.JWTExpiry).
		WithRefresh(auth.NewRefreshRepo(pool, store), cfg.RefreshTokenExpiry)
	authHandler := auth.NewHandler(authSvc, cookies, origins)
	requireAuth := authMiddleware(authSvc)

	r.Route("/api/v1", func(r chi.Router) {
		r.With(problemJSON429).Mount("/auth", auth.Routes(authHandler, requireAuth))

		r.Group(func(r chi.Router) {
			r.Use(requireAuth)

			r.Mount("/units", units.Routes(d))
			r.Mount("/countries", countries.Routes(d))
			// Finance input only reads clients.
			r.With(requireRole(everyRole...), readOnlyFor(roles.FinanceInput)).
				Mount("/clients", clients.Routes(d))
			// Only operational roles change the catalog.
			r.With(requireRole(everyRole...), readOnlyFor(roles.Finance, roles.FinanceInput)).
				Mount("/items", items.Routes(d))
			r.With(requireRole(everyRole...), readOnlyFor(roles.Finance, roles.FinanceInput)).
				Mount("/vendors", vendors.Routes(d))
			// Input roles are gated per route inside.
			r.With(requireRole(roles.Superadmin, roles.Operational, roles.OperationalInput, roles.Finance),
				readOnlyFor(roles.Finance)).
				Mount("/quotations", quotations.Routes(d))
			r.With(requireRole(everyRole...), readOnlyFor(roles.Finance, roles.FinanceInput)).
				Mount("/purchase-orders", purchaseorders.Routes(d))
			// Harga beli, never finance input.
			r.With(requireRole(roles.Superadmin, roles.Operational, roles.OperationalInput, roles.Finance),
				readOnlyFor(roles.Finance)).
				Mount("/purchases", purchases.Routes(d))
			r.With(requireRole(roles.Superadmin, roles.Operational, roles.OperationalInput, roles.Finance),
				readOnlyFor(roles.Finance)).
				Mount("/stock", stock.Routes(d))
			// Profit needs both price sides.
			r.With(requireRole(roles.Superadmin, roles.Operational, roles.Finance)).
				Mount("/profit", profit.Routes(d))
			r.With(requireRole(roles.Superadmin, roles.Finance, roles.FinanceInput)).
				Mount("/invoices", invoices.Routes(d))
			r.With(requireRole(roles.Superadmin, roles.Finance, roles.FinanceInput)).
				Mount("/cash-entries", cashentries.Routes(d))
			r.With(requireRole(roles.Superadmin, roles.Finance, roles.FinanceInput)).
				Mount("/bank-accounts", ledger.AccountRoutes(d))
			r.With(requireRole(roles.Superadmin, roles.Finance, roles.FinanceInput)).
				Mount("/receivables", ledger.ReceivableRoutes(d))
			// Vendor money, only the finance head.
			r.With(requireRole(roles.Superadmin, roles.Finance)).
				Mount("/payables", ledger.PayableRoutes(d))
			r.With(requireRole(roles.Superadmin, roles.Finance)).
				Mount("/tax-recap", ledger.TaxRoutes(d))
			r.With(requireRole(roles.Superadmin)).
				Mount("/users", users.Routes(d))
			r.With(requireRole(everyRole...)).Mount("/dashboard", dashboard.Routes(d))

			// MinIO stays internal behind the proxy.
			if storageClient != nil {
				storageH := storage.NewHandler(storageClient)
				r.With(authorizeBucket).Put("/storage/object", storageH.Put)
				r.With(authorizeBucket).Get("/storage/object", storageH.Get)
			}
		})
	})

	return r
}

// everyRole lists the roles mount gates admit.
var everyRole = []string{
	roles.Superadmin,
	roles.Operational,
	roles.OperationalInput,
	roles.Finance,
	roles.FinanceInput,
}
