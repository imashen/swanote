package api

import (
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"

	"clipboard-backend/internal/config"
	"clipboard-backend/internal/db"
	"clipboard-backend/internal/lan"
	"clipboard-backend/internal/security"
)

func NewRouter(cfg config.Config, store *db.Store, limiter *security.RateLimiter) http.Handler {
	h := NewHandler(cfg, store, limiter)
	hub := lan.NewHub(cfg)
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/health", h.Health)
	mux.HandleFunc("GET /api/network", h.NetworkInfo)
	mux.HandleFunc("GET /api/ws", hub.ServeWS)

	mux.HandleFunc("POST /api/rooms", h.CreateRoom)
	mux.HandleFunc("GET /api/rooms/{code}", h.GetRoom)
	mux.HandleFunc("PATCH /api/rooms/{code}", h.UpdateRoomSettings)
	mux.HandleFunc("DELETE /api/rooms/{code}", h.DeleteRoom)
	mux.HandleFunc("POST /api/rooms/{code}/release", h.ReleaseEmptyRoom)
	mux.HandleFunc("POST /api/rooms/{code}/items", h.AddItem)
	mux.HandleFunc("PATCH /api/rooms/{code}/items/{itemId}", h.UpdateItemPolicy)
	mux.HandleFunc("POST /api/rooms/{code}/items/{itemId}/access", h.AccessTextItem)
	mux.HandleFunc("GET /api/rooms/{code}/items/{itemId}/download", h.DownloadItem)
	mux.HandleFunc("DELETE /api/rooms/{code}/items/{itemId}", h.DeleteItem)

	if cfg.StaticDir != "" {
		mux.HandleFunc("GET /", newSPAHandler(cfg.StaticDir))
	}

	return security.SecurityHeadersMiddleware(corsMiddleware(cfg.AllowedOrigins, mux))
}

func newSPAHandler(staticDir string) http.HandlerFunc {
	indexPath := filepath.Join(staticDir, "index.html")
	return func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			http.NotFound(w, r)
			return
		}
		rel := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if rel != "" {
			if fullPath, safe := security.SafeJoinUnder(staticDir, rel); safe {
				if info, err := os.Stat(fullPath); err == nil && !info.IsDir() {
					if strings.HasPrefix(rel, "assets/") {
						w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
					} else {
						w.Header().Set("Cache-Control", "public, max-age=3600")
					}
					http.ServeFile(w, r, fullPath)
					return
				}
			}
		}
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, indexPath)
	}
}

func corsMiddleware(allowed []string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && security.IsAllowedOrigin(origin, r.Host, allowed) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-Manage-Token, X-Item-Token, X-Room-Password, X-Item-Password")
			w.Header().Set("Access-Control-Expose-Headers", "Content-Disposition, X-Item-Burned")
		}

		if r.Method == http.MethodOptions {
			if origin != "" && !security.IsAllowedOrigin(origin, r.Host, allowed) {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}

		next.ServeHTTP(w, r)
	})
}
