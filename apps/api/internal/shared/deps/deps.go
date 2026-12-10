// Package deps holds shared DI.
package deps

import (
	"context"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/live"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/session"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
)

// PdfSettings carries hardcoded PDF defaults.
type PdfSettings struct {
	SignerName          string
	QuotationSignerName string
	BankName            string
	BankAccountNo       string
	BankAccountNm       string
	PaymentTerms        string
}

// CoretaxSettings holds seller e-faktur identifiers.
type CoretaxSettings struct {
	SellerTIN   string
	SellerIDTKU string
}

// Deps holds shared application dependencies.
type Deps struct {
	// Pool serves reads.
	Pool          db.Executor
	Queries       queries.Store
	TemplatesRoot string
	Pdf           PdfSettings
	Coretax       CoretaxSettings
	Storage       *storage.Client
	// Objects stats uploads, nil without storage.
	Objects ObjectStore
	// Cookies issues and expires the refresh cookie.
	Cookies session.Cookies
	// Live fans out changes, nil means 503.
	Live *live.Hub
}

// ObjectStore confirms uploaded objects.
type ObjectStore interface {
	ObjectExists(ctx context.Context, bucket, key string) (bool, error)
}

// User id context key.

type ctxKey int

const userIDKey ctxKey = iota

// WithUserID stores user id.
func WithUserID(ctx context.Context, userID int64) context.Context {
	return context.WithValue(ctx, userIDKey, userID)
}

// CurrentUserID reads user id.
func CurrentUserID(ctx context.Context) int64 {
	if v, ok := ctx.Value(userIDKey).(int64); ok {
		return v
	}
	return 0
}

const userRoleKey ctxKey = iota + 100

// WithUserRole stores user role.
func WithUserRole(ctx context.Context, role string) context.Context {
	return context.WithValue(ctx, userRoleKey, role)
}

// CurrentUserRole reads user role.
func CurrentUserRole(ctx context.Context) string {
	if v, ok := ctx.Value(userRoleKey).(string); ok {
		return v
	}
	return ""
}
