package security

import (
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

type tokenBucket struct {
	tokens     float64
	lastRefill time.Time
}

type missWindow struct {
	count   int
	resetAt time.Time
}

type RateLimiter struct {
	mu           sync.Mutex
	reads        map[string]*tokenBucket
	writes       map[string]*tokenBucket
	misses       map[string]*missWindow
	lastCleanup  time.Time
	nowFn        func() time.Time
	missLimit    int
	missDuration time.Duration
}

func NewRateLimiter() *RateLimiter {
	return &RateLimiter{
		reads:        make(map[string]*tokenBucket),
		writes:       make(map[string]*tokenBucket),
		misses:       make(map[string]*missWindow),
		lastCleanup:  time.Now(),
		nowFn:        time.Now,
		missLimit:    15,
		missDuration: 5 * time.Minute,
	}
}

func (rl *RateLimiter) allow(buckets map[string]*tokenBucket, ip string, ratePerMin float64, burst float64) bool {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	now := rl.nowFn()
	rl.maybeCleanupLocked(now)

	b, ok := buckets[ip]
	if !ok {
		buckets[ip] = &tokenBucket{
			tokens:     burst - 1,
			lastRefill: now,
		}
		return true
	}

	elapsed := now.Sub(b.lastRefill).Seconds()
	if elapsed > 0 {
		b.tokens += elapsed * (ratePerMin / 60.0)
		if b.tokens > burst {
			b.tokens = burst
		}
		b.lastRefill = now
	}

	if b.tokens < 1 {
		return false
	}
	b.tokens -= 1
	return true
}

// AllowRead allows 120 requests/min with burst 30.
func (rl *RateLimiter) AllowRead(ip string) bool {
	return rl.allow(rl.reads, ip, 120, 30)
}

// AllowWrite allows 30 requests/min with burst 10.
func (rl *RateLimiter) AllowWrite(ip string) bool {
	return rl.allow(rl.writes, ip, 30, 10)
}

// RecordMiss records a 404 share-code miss for anti-enumeration throttling.
func (rl *RateLimiter) RecordMiss(ip string) {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	now := rl.nowFn()
	rl.maybeCleanupLocked(now)

	mw, ok := rl.misses[ip]
	if !ok || now.After(mw.resetAt) {
		rl.misses[ip] = &missWindow{
			count:   1,
			resetAt: now.Add(rl.missDuration),
		}
		return
	}
	mw.count++
}

// IsBlocked returns true when an IP reached >= 15 misses in the current 5-minute window.
func (rl *RateLimiter) IsBlocked(ip string) bool {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	now := rl.nowFn()
	mw, ok := rl.misses[ip]
	if !ok {
		return false
	}
	if now.After(mw.resetAt) {
		delete(rl.misses, ip)
		return false
	}
	return mw.count >= rl.missLimit
}

func (rl *RateLimiter) maybeCleanupLocked(now time.Time) {
	if now.Sub(rl.lastCleanup) < 2*time.Minute {
		return
	}
	rl.lastCleanup = now
	stale := now.Add(-10 * time.Minute)
	for ip, b := range rl.reads {
		if b.lastRefill.Before(stale) {
			delete(rl.reads, ip)
		}
	}
	for ip, b := range rl.writes {
		if b.lastRefill.Before(stale) {
			delete(rl.writes, ip)
		}
	}
	for ip, mw := range rl.misses {
		if now.After(mw.resetAt) {
			delete(rl.misses, ip)
		}
	}
}

// ClientIP extracts the client IP from RemoteAddr without blindly trusting X-Forwarded-For.
func ClientIP(r *http.Request, trustProxy bool) string {
	if trustProxy {
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			first := strings.TrimSpace(strings.Split(xff, ",")[0])
			if parsed := net.ParseIP(first); parsed != nil {
				return parsed.String()
			}
		}
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err != nil {
		if parsed := net.ParseIP(strings.TrimSpace(r.RemoteAddr)); parsed != nil {
			return parsed.String()
		}
		return r.RemoteAddr
	}
	return host
}
