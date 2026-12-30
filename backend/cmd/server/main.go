package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"clipboard-backend/internal/api"
	"clipboard-backend/internal/config"
	"clipboard-backend/internal/db"
	"clipboard-backend/internal/security"
)

func main() {
	cfg := config.Load()

	if err := os.MkdirAll(cfg.DataDir, 0700); err != nil {
		log.Fatalf("create data dir: %v", err)
	}
	if err := os.MkdirAll(cfg.UploadDir, 0700); err != nil {
		log.Fatalf("create upload dir: %v", err)
	}

	sqlDB, err := db.Open(cfg.DBPath)
	if err != nil {
		log.Fatalf("open db: %v", err)
	}
	store := db.NewStore(sqlDB)
	defer func() { _ = store.Close() }()

	limiter := security.NewRateLimiter()
	handler := api.NewRouter(cfg, store, limiter)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// Run initial cleanup then periodic cleanup for expired rooms and files.
	runCleanup(ctx, store, cfg.UploadDir)
	go func() {
		ticker := time.NewTicker(cfg.CleanupInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				runCleanup(ctx, store, cfg.UploadDir)
			}
		}
	}()

	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		log.Printf("clipboard backend listening on http://%s (ttl=%s, db=%s)", cfg.Addr, cfg.RoomTTL, cfg.DBPath)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server error: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("shutting down backend...")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("shutdown error: %v", err)
	}
}

func runCleanup(ctx context.Context, store *db.Store, uploadDir string) {
	ids, err := store.CleanupExpiredRooms(ctx, time.Now().UnixMilli())
	if err != nil {
		log.Printf("cleanup expired rooms error: %v", err)
		return
	}
	for _, id := range ids {
		if dir, safe := security.SafeJoinUnder(uploadDir, id); safe {
			_ = os.RemoveAll(dir)
		}
	}
	if len(ids) > 0 {
		log.Printf("cleaned up %d expired room(s)", len(ids))
	}
}
