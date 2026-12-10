package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/app"
)

func main() {
	bootstrap := flag.Bool("bootstrap", false, "Run migrations + superadmin seed then exit")
	healthcheck := flag.Bool("healthcheck", false, "Probe /readyz on the local server then exit")
	flag.Parse()

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	if *healthcheck {
		os.Exit(probeReadyz())
	}

	cfg, err := app.LoadConfig()
	if err != nil {
		logger.Error("load config", "error", err)
		os.Exit(1)
	}

	// Rebuild with the configured level and request-id.
	logger = app.NewLogger(os.Stdout, cfg.SlogLevel())
	slog.SetDefault(logger)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	srv, err := app.NewServer(ctx, cfg)
	if err != nil {
		logger.Error("build server", "error", err)
		os.Exit(1)
	}
	// Close after Shutdown so draining handlers finish.
	defer srv.Close()

	if *bootstrap {
		logger.Info("bootstrap done")
		return
	}

	go func() {
		logger.Info("listening", "addr", cfg.HTTPAddr)
		if err := srv.HTTP.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("serve", "error", err)
			stop()
		}
	}()

	<-ctx.Done()
	logger.Info("shutting down")
	// Above 60s handlers, under 80s stop grace.
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 70*time.Second)
	defer cancel()
	if err := srv.HTTP.Shutdown(shutdownCtx); err != nil {
		logger.Error("shutdown", "error", err)
	}
}

// probeReadyz backs the container healthcheck, 0 ready.
func probeReadyz() int {
	addr := os.Getenv("HTTP_ADDR")
	if addr == "" {
		addr = ":8080"
	}
	client := &http.Client{Timeout: 3 * time.Second}
	res, err := client.Get("http://localhost" + addr + "/readyz")
	if err != nil {
		return 1
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}
