package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/auth"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/live"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

// Server owns the HTTP server and pool.
type Server struct {
	HTTP      *http.Server
	pool      *pgxpool.Pool
	stopPurge context.CancelFunc
	purgeDone chan struct{}
}

// Close joins the purge, then releases pool.
func (s *Server) Close() {
	if s == nil {
		return
	}
	if s.stopPurge != nil {
		s.stopPurge()
		<-s.purgeDone
	}
	if s.pool != nil {
		s.pool.Close()
	}
}

// NewServer closes the pool on any failure.
func NewServer(ctx context.Context, cfg Config) (*Server, error) {
	pool, err := db.NewPool(ctx, cfg.DatabaseURL, cfg.TZ)
	if err != nil {
		return nil, fmt.Errorf("open pool: %w", err)
	}
	hub := live.NewHub()
	httpSrv, store, err := buildServer(ctx, cfg, pool, WithLive(hub))
	if err != nil {
		pool.Close()
		return nil, err
	}
	// Editor streams end when the drain starts.
	httpSrv.RegisterOnShutdown(hub.Close)
	s := &Server{HTTP: httpSrv, pool: pool, purgeDone: make(chan struct{})}
	// Child of ctx so Close can join.
	purgeCtx, cancel := context.WithCancel(ctx)
	s.stopPurge = cancel
	go func() {
		defer close(s.purgeDone)
		// The listener holds a pool connection.
		listenDone := make(chan struct{})
		go func() {
			defer close(listenDone)
			live.Listen(purgeCtx, pool, hub, time.Second)
		}()
		runRefreshPurgeLoop(purgeCtx, auth.NewRefreshRepo(pool, store), refreshPurgeInterval)
		<-listenDone
	}()
	return s, nil
}

// buildServer wires migrations, seeds and routes.
func buildServer(ctx context.Context, cfg Config, pool *pgxpool.Pool, opts ...RouterOption) (*http.Server, queries.Store, error) {
	// Dates and document numbers need WIB.
	if cfg.TZ != "" {
		var sessionTZ string
		if err := pool.QueryRow(ctx, "SHOW timezone").Scan(&sessionTZ); err != nil {
			return nil, nil, fmt.Errorf("read db session timezone: %w", err)
		}
		if sessionTZ != cfg.TZ {
			return nil, nil, fmt.Errorf("db session timezone is %q, want %q", sessionTZ, cfg.TZ)
		}
	}
	if err := db.RunMigrations(ctx, pool); err != nil {
		return nil, nil, fmt.Errorf("run migrations: %w", err)
	}
	if err := users.SeedSuperadmin(ctx, pool, users.SeedConfig{
		Email:    cfg.SuperadminEmail,
		Name:     cfg.SuperadminName,
		Password: cfg.SuperadminPassword,
	}); err != nil {
		return nil, nil, fmt.Errorf("seed superadmin: %w", err)
	}
	if cfg.Superadmin2Email != "" && cfg.Superadmin2Password != "" {
		if err := users.SeedSuperadmin(ctx, pool, users.SeedConfig{
			Email:    cfg.Superadmin2Email,
			Name:     cfg.Superadmin2Name,
			Password: cfg.Superadmin2Password,
		}); err != nil {
			return nil, nil, fmt.Errorf("seed second superadmin: %w", err)
		}
	}

	store, err := queries.Load()
	if err != nil {
		return nil, nil, fmt.Errorf("load queries: %w", err)
	}

	storageClient, err := storage.New(ctx, storage.Config{
		Endpoint:  cfg.MinioEndpoint,
		AccessKey: cfg.MinioAccessKey,
		SecretKey: cfg.MinioSecretKey,
		UseSSL:    cfg.MinioUseSSL,
	})
	if err != nil {
		if errors.Is(err, storage.ErrNotConfigured) {
			slog.WarnContext(ctx, "storage disabled (missing MINIO_ACCESS_KEY/SECRET_KEY)")
			storageClient = nil
		} else {
			return nil, nil, fmt.Errorf("init storage: %w", err)
		}
	}

	r := NewRouter(cfg, pool, store, storageClient, opts...)

	return &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           r,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		// Above the 60s render budget on purpose.
		WriteTimeout: 90 * time.Second,
		IdleTimeout:  120 * time.Second,
	}, store, nil
}
