package app

import (
	"context"
	"log/slog"
	"time"
)

// Refresh-token retention sweep.

// refreshPurgeInterval is the sweep period.
const refreshPurgeInterval = 24 * time.Hour

// refreshPurger lets tests skip the database.
type refreshPurger interface {
	PurgeExpired(ctx context.Context) (int64, error)
}

// runRefreshPurgeLoop sweeps at start, then every interval.
func runRefreshPurgeLoop(ctx context.Context, repo refreshPurger, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		if ctx.Err() != nil {
			return
		}
		if n, err := repo.PurgeExpired(ctx); err != nil {
			if ctx.Err() != nil {
				return
			}
			slog.ErrorContext(ctx, "refresh token purge", "error", err.Error())
		} else if n > 0 {
			slog.InfoContext(ctx, "refresh token purge", "deleted", n)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
