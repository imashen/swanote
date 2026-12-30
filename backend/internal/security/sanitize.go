package security

import (
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

var (
	shareCodeRegex = regexp.MustCompile(`^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$`)
	hexIDRegex     = regexp.MustCompile(`^[0-9a-f]{32}$`)
)

// NormalizeShareCode trims whitespace, removes '-' and spaces, uppercases,
// and validates strictly against the 8-char unambiguous share-code alphabet.
func NormalizeShareCode(raw string) (string, bool) {
	var b strings.Builder
	b.Grow(ShareCodeLength)
	for _, r := range strings.ToUpper(strings.TrimSpace(raw)) {
		if r == '-' || unicode.IsSpace(r) {
			continue
		}
		b.WriteRune(r)
	}
	normalized := b.String()
	if !shareCodeRegex.MatchString(normalized) {
		return "", false
	}
	return normalized, true
}

// ValidateHexID checks that an ID is strictly 32 lowercase hex characters.
func ValidateHexID(id string) bool {
	return hexIDRegex.MatchString(id)
}

// SanitizeFilename produces a safe single-segment filename capped at 120 runes.
func SanitizeFilename(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	name = filepath.Base(name)

	var b strings.Builder
	for _, r := range name {
		if r == 0 || r == '\r' || r == '\n' || r == '/' || r == '\\' || r == '"' || unicode.IsControl(r) {
			continue
		}
		b.WriteRune(r)
	}
	cleaned := strings.TrimSpace(b.String())
	cleaned = strings.Trim(cleaned, ".")
	if cleaned == "" || cleaned == "." || cleaned == ".." {
		return "unnamed.bin"
	}

	if utf8.RuneCountInString(cleaned) > 120 {
		ext := filepath.Ext(cleaned)
		if utf8.RuneCountInString(ext) > 16 {
			ext = ""
		}
		runes := []rune(strings.TrimSuffix(cleaned, ext))
		keep := 120 - utf8.RuneCountInString(ext)
		if keep < 1 {
			keep = 1
		}
		if len(runes) > keep {
			runes = runes[:keep]
		}
		cleaned = string(runes) + ext
	}
	return cleaned
}

// FormatContentDisposition formats an RFC 6266 safe attachment header.
func FormatContentDisposition(filename string) string {
	safe := SanitizeFilename(filename)
	var ascii strings.Builder
	for _, r := range safe {
		if r >= 0x20 && r <= 0x7e && r != '"' && r != '\\' && r != ';' {
			ascii.WriteRune(r)
		} else {
			ascii.WriteByte('_')
		}
	}
	asciiName := strings.TrimSpace(ascii.String())
	if asciiName == "" {
		asciiName = "download.bin"
	}
	encoded := url.PathEscape(safe)
	return `attachment; filename="` + asciiName + `"; filename*=UTF-8''` + encoded
}

// SafeJoinUnder resolves relPath inside baseDir and ensures it stays strictly under baseDir.
func SafeJoinUnder(baseDir, relPath string) (string, bool) {
	if relPath == "" || filepath.IsAbs(relPath) {
		return "", false
	}
	absBase, err := filepath.Abs(baseDir)
	if err != nil {
		return "", false
	}
	joined := filepath.Join(absBase, filepath.Clean(relPath))
	absJoined, err := filepath.Abs(joined)
	if err != nil {
		return "", false
	}
	rel, err := filepath.Rel(absBase, absJoined)
	if err != nil {
		return "", false
	}
	if rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", false
	}
	return absJoined, true
}

// SecurityHeadersMiddleware attaches defensive security headers to every response.
func SecurityHeadersMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		if strings.HasPrefix(r.URL.Path, "/api/") {
			h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
			h.Set("Cache-Control", "no-store")
		} else {
			h.Set(
				"Content-Security-Policy",
				"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
			)
		}
		next.ServeHTTP(w, r)
	})
}
