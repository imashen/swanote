package config

import (
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type Config struct {
	Addr            string
	DataDir         string
	DBPath          string
	UploadDir       string
	StaticDir       string
	SiteURL         string
	RoomTTL         time.Duration
	EmptyRoomTTL    time.Duration
	CleanupInterval time.Duration
	MaxTextBytes    int64
	MaxFileBytes    int64
	MaxRoomBytes    int64
	AllowedOrigins  []string
	TrustProxy      bool
}

func Load() Config {
	addr := strings.TrimSpace(os.Getenv("CLIPBOARD_ADDR"))
	if addr == "" {
		addr = "127.0.0.1:8080"
	}

	dataDir := strings.TrimSpace(os.Getenv("CLIPBOARD_DATA_DIR"))
	if dataDir == "" {
		dataDir = "./data"
	}

	originsEnv := strings.TrimSpace(os.Getenv("CLIPBOARD_CORS_ORIGINS"))
	var origins []string
	if originsEnv == "" {
		origins = []string{"http://localhost:5173", "http://127.0.0.1:5173"}
	} else {
		for _, part := range strings.Split(originsEnv, ",") {
			trimmed := strings.TrimSpace(part)
			if trimmed != "" {
				origins = append(origins, trimmed)
			}
		}
	}

	rawSiteURL := strings.TrimSpace(os.Getenv("SITE_URL"))
	if rawSiteURL == "" {
		rawSiteURL = strings.TrimSpace(os.Getenv("CLIPBOARD_SITE_URL"))
	}
	siteURL := ""
	if rawSiteURL != "" {
		trimmed := strings.TrimRight(rawSiteURL, "/")
		if u, err := url.Parse(trimmed); err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" {
			siteURL = trimmed
			siteOrigin := u.Scheme + "://" + u.Host
			exists := false
			for _, o := range origins {
				if strings.EqualFold(o, siteOrigin) {
					exists = true
					break
				}
			}
			if !exists {
				origins = append(origins, siteOrigin)
			}
		}
	}

	return Config{
		Addr:            addr,
		DataDir:         dataDir,
		DBPath:          filepath.Join(dataDir, "clipboard.db"),
		UploadDir:       filepath.Join(dataDir, "uploads"),
		StaticDir:       strings.TrimSpace(os.Getenv("CLIPBOARD_STATIC_DIR")),
		SiteURL:         siteURL,
		RoomTTL:         15 * time.Minute,
		EmptyRoomTTL:    3 * time.Minute,
		CleanupInterval: 30 * time.Second,
		MaxTextBytes:    512 * 1024,       // 512 KB
		MaxFileBytes:    10 * 1024 * 1024, // 10 MB
		MaxRoomBytes:    50 * 1024 * 1024, // 50 MB
		AllowedOrigins:  origins,
		TrustProxy:      os.Getenv("CLIPBOARD_TRUST_PROXY") == "1",
	}
}
