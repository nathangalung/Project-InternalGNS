package httpx

import (
	"context"
	"log/slog"
)

// WarnIfTruncated logs a list capped below total.
func WarnIfTruncated(ctx context.Context, op string, total int64, returned int) {
	if total > int64(returned) {
		slog.WarnContext(ctx, "list truncated below total",
			"op", op, "total", total, "returned", returned)
	}
}
