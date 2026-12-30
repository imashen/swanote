package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"clipboard-backend/internal/config"
	"clipboard-backend/internal/db"
	"clipboard-backend/internal/security"
)

type testEnv struct {
	cfg     config.Config
	store   *db.Store
	handler *Handler
	router  http.Handler
	limiter *security.RateLimiter
	now     time.Time
}

func newTestEnv(t *testing.T, mutate func(*config.Config)) *testEnv {
	t.Helper()
	dir := t.TempDir()
	cfg := config.Config{
		Addr:            "127.0.0.1:0",
		DataDir:         dir,
		DBPath:          filepath.Join(dir, "test.db"),
		UploadDir:       filepath.Join(dir, "uploads"),
		RoomTTL:         15 * time.Minute,
		EmptyRoomTTL:    3 * time.Minute,
		CleanupInterval: 30 * time.Second,
		MaxTextBytes:    64 * 1024,
		MaxFileBytes:    1024 * 1024,
		MaxRoomBytes:    2 * 1024 * 1024,
		AllowedOrigins:  []string{"http://localhost:5173"},
	}
	if mutate != nil {
		mutate(&cfg)
	}
	if err := os.MkdirAll(cfg.UploadDir, 0700); err != nil {
		t.Fatalf("mkdir uploads: %v", err)
	}
	sqlDB, err := db.Open(cfg.DBPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	store := db.NewStore(sqlDB)
	limiter := security.NewRateLimiter()
	h := NewHandler(cfg, store, limiter)
	now := time.Now()
	env := &testEnv{
		cfg:     cfg,
		store:   store,
		handler: h,
		limiter: limiter,
		now:     now,
	}
	h.nowFn = func() time.Time { return env.now }

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", h.Health)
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
	env.router = security.SecurityHeadersMiddleware(mux)
	return env
}

func (e *testEnv) doJSON(t *testing.T, method, path string, body any, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode body: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	req.RemoteAddr = "127.0.0.1:40000"
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rr := httptest.NewRecorder()
	e.router.ServeHTTP(rr, req)
	return rr
}

func (e *testEnv) uploadFile(t *testing.T, code, filename string, data []byte, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	part, err := mw.CreateFormFile("file", filename)
	if err != nil {
		t.Fatalf("create form file: %v", err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatalf("write part: %v", err)
	}
	if err := mw.Close(); err != nil {
		t.Fatalf("close multipart: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/rooms/"+code+"/items", &body)
	req.RemoteAddr = "127.0.0.1:40000"
	req.Header.Set("Content-Type", mw.FormDataContentType())
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rr := httptest.NewRecorder()
	e.router.ServeHTTP(rr, req)
	return rr
}

func TestHappyPathTextAndFile(t *testing.T) {
	env := newTestEnv(t, nil)

	// 1. Create room with initial text.
	rr := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{
		WriteMode:   "collaborative",
		DeleteMode:  "owner_only",
		InitialText: "hello clipboard",
	}, nil)
	if rr.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", rr.Code, rr.Body.String())
	}
	var created CreateRoomResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &created); err != nil {
		t.Fatalf("unmarshal created: %v", err)
	}
	if created.Room.Code == "" || created.OwnerToken == "" || created.Item == nil {
		t.Fatalf("unexpected create response: %+v", created)
	}

	// 2. Upload file (using a dangerous path-like filename to test sanitization).
	fileBytes := []byte("secret-file-payload-12345")
	rr = env.uploadFile(t, created.Room.Code, `../../evil<script>.txt`, fileBytes, nil)
	if rr.Code != http.StatusCreated {
		t.Fatalf("expected 201 upload, got %d: %s", rr.Code, rr.Body.String())
	}
	var uploaded AddItemResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &uploaded); err != nil {
		t.Fatalf("unmarshal uploaded: %v", err)
	}
	if strings.Contains(uploaded.Item.FileName, "..") || strings.Contains(uploaded.Item.FileName, "/") {
		t.Fatalf("filename not sanitized: %q", uploaded.Item.FileName)
	}

	// 3. Get room and verify both items exist and no secrets leak.
	rr = env.doJSON(t, http.MethodGet, "/api/rooms/"+created.Room.Code, nil, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200 get room, got %d: %s", rr.Code, rr.Body.String())
	}
	raw := rr.Body.String()
	if strings.Contains(raw, "token_hash") || strings.Contains(raw, "file_path") || strings.Contains(raw, "password_hash") {
		t.Fatalf("sensitive field leaked in response: %s", raw)
	}

	// 4. Download file and verify security headers.
	req := httptest.NewRequest(http.MethodGet, "/api/rooms/"+created.Room.Code+"/items/"+uploaded.Item.ID+"/download", nil)
	req.RemoteAddr = "127.0.0.1:40000"
	dlRR := httptest.NewRecorder()
	env.router.ServeHTTP(dlRR, req)
	if dlRR.Code != http.StatusOK {
		t.Fatalf("expected 200 download, got %d: %s", dlRR.Code, dlRR.Body.String())
	}
	gotData, _ := io.ReadAll(dlRR.Body)
	if !bytes.Equal(gotData, fileBytes) {
		t.Fatalf("downloaded bytes mismatch")
	}
	if !strings.HasPrefix(dlRR.Header().Get("Content-Disposition"), "attachment;") {
		t.Fatalf("expected attachment Content-Disposition, got %q", dlRR.Header().Get("Content-Disposition"))
	}
	if dlRR.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("expected nosniff header")
	}
	if dlRR.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("expected no-store header")
	}
}

func TestSQLInjectionResilience(t *testing.T) {
	env := newTestEnv(t, nil)

	rr := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{
		InitialText: "'; DROP TABLE rooms; --",
	}, nil)
	if rr.Code != http.StatusCreated {
		t.Fatalf("expected 201 with SQL-like text, got %d: %s", rr.Code, rr.Body.String())
	}
	var created CreateRoomResponse
	_ = json.Unmarshal(rr.Body.Bytes(), &created)

	// SQLi payloads in share code path.
	payloads := []string{
		"' OR '1'='1",
		"ABCD1234' UNION SELECT 1--",
		"' OR 1=1--",
		"../../etc/passwd",
	}
	for _, p := range payloads {
		req := httptest.NewRequest(http.MethodGet, "/api/rooms/"+url.PathEscape(p), nil)
		req.RemoteAddr = "127.0.0.1:40001"
		res := httptest.NewRecorder()
		env.router.ServeHTTP(res, req)
		if res.Code != http.StatusBadRequest && res.Code != http.StatusNotFound {
			t.Fatalf("expected 400/404 for payload %q, got %d", p, res.Code)
		}
	}

	// Verify DB and original room remain intact.
	rr = env.doJSON(t, http.MethodGet, "/api/rooms/"+created.Room.Code, nil, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected room to survive SQLi payloads, got %d", rr.Code)
	}
	var got GetRoomResponse
	_ = json.Unmarshal(rr.Body.Bytes(), &got)
	if len(got.Items) != 1 || got.Items[0].Content != "'; DROP TABLE rooms; --" {
		t.Fatalf("unexpected stored content: %+v", got.Items)
	}
}

func TestAuthorizationAndAntiIDOR(t *testing.T) {
	env := newTestEnv(t, nil)

	// Create Room A (owner_only write & delete).
	rrA := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{
		WriteMode:   "owner_only",
		DeleteMode:  "owner_only",
		InitialText: "room A secret",
	}, nil)
	var roomA CreateRoomResponse
	_ = json.Unmarshal(rrA.Body.Bytes(), &roomA)

	// Non-owner cannot add item in owner_only room.
	rr := env.doJSON(t, http.MethodPost, "/api/rooms/"+roomA.Room.Code+"/items", AddItemRequest{
		Content: "intruder text",
	}, nil)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected 403 non-owner write, got %d", rr.Code)
	}

	// Non-owner cannot delete room in owner_only mode.
	rr = env.doJSON(t, http.MethodDelete, "/api/rooms/"+roomA.Room.Code, nil, nil)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected 403 non-owner delete room, got %d", rr.Code)
	}

	// Create Room B (collaborative write, owner_only delete).
	rrB := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{
		WriteMode:  "collaborative",
		DeleteMode: "owner_only",
	}, nil)
	var roomB CreateRoomResponse
	_ = json.Unmarshal(rrB.Body.Bytes(), &roomB)

	// Participant adds item to Room B.
	rrAdd := env.doJSON(t, http.MethodPost, "/api/rooms/"+roomB.Room.Code+"/items", AddItemRequest{
		Content: "participant item",
	}, nil)
	if rrAdd.Code != http.StatusCreated {
		t.Fatalf("expected 201 participant add, got %d", rrAdd.Code)
	}
	var added AddItemResponse
	_ = json.Unmarshal(rrAdd.Body.Bytes(), &added)

	// Another participant cannot delete it without token.
	rrDelNoTok := env.doJSON(t, http.MethodDelete, "/api/rooms/"+roomB.Room.Code+"/items/"+added.Item.ID, nil, nil)
	if rrDelNoTok.Code != http.StatusForbidden {
		t.Fatalf("expected 403 delete without token, got %d", rrDelNoTok.Code)
	}

	// Cross-room IDOR: accessing/deleting Room B's item via Room A's code returns 404.
	rrIDOR := env.doJSON(t, http.MethodDelete, "/api/rooms/"+roomA.Room.Code+"/items/"+added.Item.ID, nil, map[string]string{
		"X-Manage-Token": roomA.OwnerToken,
	})
	if rrIDOR.Code != http.StatusNotFound {
		t.Fatalf("expected 404 cross-room IDOR delete, got %d", rrIDOR.Code)
	}

	// Participant CAN delete own item using X-Item-Token.
	rrDelOwn := env.doJSON(t, http.MethodDelete, "/api/rooms/"+roomB.Room.Code+"/items/"+added.Item.ID, nil, map[string]string{
		"X-Item-Token": added.ItemToken,
	})
	if rrDelOwn.Code != http.StatusOK {
		t.Fatalf("expected 200 delete with item token, got %d: %s", rrDelOwn.Code, rrDelOwn.Body.String())
	}

	// Owner CAN delete another user's item.
	rrAdd2 := env.doJSON(t, http.MethodPost, "/api/rooms/"+roomB.Room.Code+"/items", AddItemRequest{
		Content: "second participant item",
	}, nil)
	var added2 AddItemResponse
	_ = json.Unmarshal(rrAdd2.Body.Bytes(), &added2)

	rrOwnerDel := env.doJSON(t, http.MethodDelete, "/api/rooms/"+roomB.Room.Code+"/items/"+added2.Item.ID, nil, map[string]string{
		"X-Manage-Token": roomB.OwnerToken,
	})
	if rrOwnerDel.Code != http.StatusOK {
		t.Fatalf("expected 200 owner delete item, got %d", rrOwnerDel.Code)
	}
}

func TestPasswordProtection(t *testing.T) {
	env := newTestEnv(t, nil)

	rr := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{
		Password:    "MySecret!23",
		InitialText: "protected note",
	}, nil)
	if rr.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d", rr.Code)
	}
	var created CreateRoomResponse
	_ = json.Unmarshal(rr.Body.Bytes(), &created)

	// Missing password -> 401.
	rr = env.doJSON(t, http.MethodGet, "/api/rooms/"+created.Room.Code, nil, nil)
	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 missing pwd, got %d", rr.Code)
	}

	// Wrong password -> 401.
	rr = env.doJSON(t, http.MethodGet, "/api/rooms/"+created.Room.Code, nil, map[string]string{
		"X-Room-Password": "wrong",
	})
	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 wrong pwd, got %d", rr.Code)
	}

	// Correct password -> 200.
	rr = env.doJSON(t, http.MethodGet, "/api/rooms/"+created.Room.Code, nil, map[string]string{
		"X-Room-Password": "MySecret!23",
	})
	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200 right pwd, got %d", rr.Code)
	}

	// Owner token bypasses password -> 200.
	rr = env.doJSON(t, http.MethodGet, "/api/rooms/"+created.Room.Code, nil, map[string]string{
		"X-Manage-Token": created.OwnerToken,
	})
	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200 owner bypass pwd, got %d", rr.Code)
	}
}

func TestExpirationCleanupAndManualBurn(t *testing.T) {
	env := newTestEnv(t, func(c *config.Config) {
		c.RoomTTL = 15 * time.Minute
	})

	// Create room with file.
	rr := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{
		DeleteMode: "anyone",
	}, nil)
	var created CreateRoomResponse
	_ = json.Unmarshal(rr.Body.Bytes(), &created)

	rrUp := env.uploadFile(t, created.Room.Code, "temp.txt", []byte("bye soon"), nil)
	if rrUp.Code != http.StatusCreated {
		t.Fatalf("upload failed: %d", rrUp.Code)
	}

	// Advance clock past 15 minutes.
	env.now = env.now.Add(16 * time.Minute)
	rrGet := env.doJSON(t, http.MethodGet, "/api/rooms/"+created.Room.Code, nil, nil)
	if rrGet.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after TTL, got %d", rrGet.Code)
	}

	ids, err := env.store.CleanupExpiredRooms(context.Background(), env.now.UnixMilli())
	if err != nil {
		t.Fatalf("cleanup error: %v", err)
	}
	if len(ids) != 1 {
		t.Fatalf("expected 1 expired room cleaned up, got %d", len(ids))
	}
	for _, id := range ids {
		_ = os.RemoveAll(filepath.Join(env.cfg.UploadDir, id))
	}
	if _, err := os.Stat(filepath.Join(env.cfg.UploadDir, ids[0])); !os.IsNotExist(err) {
		t.Fatalf("expected upload dir to be removed")
	}

	// Manual immediate burn removes room and uploaded dir.
	rr2 := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{
		DeleteMode: "owner_only",
	}, nil)
	var room2 CreateRoomResponse
	_ = json.Unmarshal(rr2.Body.Bytes(), &room2)
	rrUp2 := env.uploadFile(t, room2.Room.Code, "burn.txt", []byte("burn now"), nil)
	if rrUp2.Code != http.StatusCreated {
		t.Fatalf("upload2 failed: %d", rrUp2.Code)
	}

	rrBurn := env.doJSON(t, http.MethodDelete, "/api/rooms/"+room2.Room.Code, nil, map[string]string{
		"X-Manage-Token": room2.OwnerToken,
	})
	if rrBurn.Code != http.StatusOK {
		t.Fatalf("expected 200 manual burn, got %d", rrBurn.Code)
	}
	entries, _ := os.ReadDir(env.cfg.UploadDir)
	if len(entries) != 0 {
		t.Fatalf("expected no remaining upload dirs, got %d", len(entries))
	}
}

func TestBruteForceRateLimitAndSizeLimits(t *testing.T) {
	env := newTestEnv(t, func(c *config.Config) {
		c.MaxTextBytes = 64
		c.MaxFileBytes = 128
	})

	// Oversized text -> 413.
	rr := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{
		InitialText: strings.Repeat("a", 100),
	}, nil)
	if rr.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 oversized text, got %d", rr.Code)
	}

	// Valid room, oversized file -> 413.
	rr = env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{}, nil)
	var created CreateRoomResponse
	_ = json.Unmarshal(rr.Body.Bytes(), &created)

	rrFile := env.uploadFile(t, created.Room.Code, "big.bin", bytes.Repeat([]byte("x"), 256), nil)
	if rrFile.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 oversized file, got %d", rrFile.Code)
	}

	// Repeated missing share code lookups trigger 429.
	var got429 bool
	for i := 0; i < 20; i++ {
		req := httptest.NewRequest(http.MethodGet, "/api/rooms/23456789", nil)
		req.RemoteAddr = "192.0.2.99:55555"
		res := httptest.NewRecorder()
		env.router.ServeHTTP(res, req)
		if res.Code == http.StatusTooManyRequests {
			got429 = true
			break
		}
	}
	if !got429 {
		t.Fatalf("expected 429 after repeated invalid room lookups")
	}
}

func TestEmptyRoomAutoReleaseAndPromotion(t *testing.T) {
	env := newTestEnv(t, func(c *config.Config) {
		c.RoomTTL = 15 * time.Minute
		c.EmptyRoomTTL = 3 * time.Minute
	})

	// 1. Empty room expires after EmptyRoomTTL (3m).
	rr1 := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{}, nil)
	var empty1 CreateRoomResponse
	_ = json.Unmarshal(rr1.Body.Bytes(), &empty1)
	if empty1.Room.HasContent {
		t.Fatalf("expected new empty room to have has_content=false")
	}

	env.now = env.now.Add(4 * time.Minute)
	if rr := env.doJSON(t, http.MethodGet, "/api/rooms/"+empty1.Room.Code, nil, nil); rr.Code != http.StatusNotFound {
		t.Fatalf("expected empty room to expire after EmptyRoomTTL, got %d", rr.Code)
	}
	ids, err := env.store.CleanupExpiredRooms(context.Background(), env.now.UnixMilli())
	if err != nil || len(ids) != 1 {
		t.Fatalf("expected 1 empty room cleaned up, got %d (err=%v)", len(ids), err)
	}

	// 2. Manual release rejects non-owner and releases empty room for owner.
	rr2 := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{}, nil)
	var empty2 CreateRoomResponse
	_ = json.Unmarshal(rr2.Body.Bytes(), &empty2)

	if rr := env.doJSON(t, http.MethodPost, "/api/rooms/"+empty2.Room.Code+"/release", nil, nil); rr.Code != http.StatusForbidden {
		t.Fatalf("expected 403 non-owner release, got %d", rr.Code)
	}
	rrRel := env.doJSON(t, http.MethodPost, "/api/rooms/"+empty2.Room.Code+"/release", nil, map[string]string{
		"X-Manage-Token": empty2.OwnerToken,
	})
	if rrRel.Code != http.StatusOK || !strings.Contains(rrRel.Body.String(), `"released":true`) {
		t.Fatalf("expected released=true, got %d %s", rrRel.Code, rrRel.Body.String())
	}
	if rr := env.doJSON(t, http.MethodGet, "/api/rooms/"+empty2.Room.Code, nil, nil); rr.Code != http.StatusNotFound {
		t.Fatalf("expected released room to be 404, got %d", rr.Code)
	}

	// 3. Adding first item promotes room to has_content=true with fresh 15m TTL and blocks release.
	rr3 := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{}, nil)
	var room3 CreateRoomResponse
	_ = json.Unmarshal(rr3.Body.Bytes(), &room3)

	env.now = env.now.Add(2 * time.Minute)
	expectedExp := env.now.Add(15 * time.Minute).UnixMilli()
	rrAdd := env.doJSON(t, http.MethodPost, "/api/rooms/"+room3.Room.Code+"/items", AddItemRequest{
		Content: "first content",
	}, map[string]string{"X-Manage-Token": room3.OwnerToken})
	if rrAdd.Code != http.StatusCreated {
		t.Fatalf("expected 201 add item, got %d", rrAdd.Code)
	}
	var added AddItemResponse
	_ = json.Unmarshal(rrAdd.Body.Bytes(), &added)
	if added.ExpiresAt != expectedExp {
		t.Fatalf("expected expires_at=%d, got %d", expectedExp, added.ExpiresAt)
	}

	// Advance past initial 3m empty TTL; room must remain active.
	env.now = env.now.Add(5 * time.Minute)
	rrGet3 := env.doJSON(t, http.MethodGet, "/api/rooms/"+room3.Room.Code, nil, nil)
	if rrGet3.Code != http.StatusOK {
		t.Fatalf("expected promoted room to stay alive past empty TTL, got %d", rrGet3.Code)
	}

	// Release must NOT delete a room that has content.
	rrNoRel := env.doJSON(t, http.MethodPost, "/api/rooms/"+room3.Room.Code+"/release", nil, map[string]string{
		"X-Manage-Token": room3.OwnerToken,
	})
	if rrNoRel.Code != http.StatusOK || !strings.Contains(rrNoRel.Body.String(), `"released":false`) {
		t.Fatalf("expected released=false for non-empty room, got %d %s", rrNoRel.Code, rrNoRel.Body.String())
	}

	// 4. PATCH settings rejects non-owner and updates for owner.
	if rr := env.doJSON(t, http.MethodPatch, "/api/rooms/"+room3.Room.Code, UpdateRoomSettingsRequest{
		WriteMode: "owner_only",
	}, nil); rr.Code != http.StatusForbidden {
		t.Fatalf("expected 403 non-owner patch, got %d", rr.Code)
	}
	rrPatch := env.doJSON(t, http.MethodPatch, "/api/rooms/"+room3.Room.Code, UpdateRoomSettingsRequest{
		WriteMode:  "owner_only",
		DeleteMode: "anyone",
	}, map[string]string{"X-Manage-Token": room3.OwnerToken})
	if rrPatch.Code != http.StatusOK || !strings.Contains(rrPatch.Body.String(), `"write_mode":"owner_only"`) {
		t.Fatalf("expected updated room settings, got %d %s", rrPatch.Code, rrPatch.Body.String())
	}
}

func TestPerItemFineGrainedPermissions(t *testing.T) {
	env := newTestEnv(t, nil)

	// Create room with delete_mode='anyone'.
	rr := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{
		WriteMode:  "collaborative",
		DeleteMode: "anyone",
	}, nil)
	var room CreateRoomResponse
	_ = json.Unmarshal(rr.Body.Bytes(), &room)

	// 1. Add text with delete_policy='owner_only', password, and max_access=1 (burn after read).
	rrText := env.doJSON(t, http.MethodPost, "/api/rooms/"+room.Room.Code+"/items", AddItemRequest{
		Content:      "top-secret-once",
		DeletePolicy: "owner_only",
		Password:     "ItemPwd99",
		MaxAccess:    1,
		Pinned:       true,
	}, map[string]string{"X-Manage-Token": room.OwnerToken})
	if rrText.Code != http.StatusCreated {
		t.Fatalf("expected 201 protected item, got %d: %s", rrText.Code, rrText.Body.String())
	}
	var addedText AddItemResponse
	_ = json.Unmarshal(rrText.Body.Bytes(), &addedText)
	if !addedText.Item.ContentLocked || addedText.Item.Content != "" || !addedText.Item.Pinned {
		t.Fatalf("expected redacted pinned item, got %+v", addedText.Item)
	}

	// Stranger cannot delete item overridden to owner_only despite room delete_mode='anyone'.
	if res := env.doJSON(t, http.MethodDelete, "/api/rooms/"+room.Room.Code+"/items/"+addedText.Item.ID, nil, nil); res.Code != http.StatusForbidden {
		t.Fatalf("expected 403 stranger delete on owner_only item, got %d", res.Code)
	}

	// GET room never leaks locked content.
	rrList := env.doJSON(t, http.MethodGet, "/api/rooms/"+room.Room.Code, nil, nil)
	if strings.Contains(rrList.Body.String(), "top-secret-once") {
		t.Fatalf("locked text content leaked in GET room: %s", rrList.Body.String())
	}

	// Access without/wrong password -> 401.
	if res := env.doJSON(t, http.MethodPost, "/api/rooms/"+room.Room.Code+"/items/"+addedText.Item.ID+"/access", nil, nil); res.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 missing item pwd, got %d", res.Code)
	}
	if res := env.doJSON(t, http.MethodPost, "/api/rooms/"+room.Room.Code+"/items/"+addedText.Item.ID+"/access", nil, map[string]string{"X-Item-Password": "wrong"}); res.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 wrong item pwd, got %d", res.Code)
	}

	// Access with correct password succeeds AND burns item (max_access=1).
	rrAcc := env.doJSON(t, http.MethodPost, "/api/rooms/"+room.Room.Code+"/items/"+addedText.Item.ID+"/access", nil, map[string]string{"X-Item-Password": "ItemPwd99"})
	if rrAcc.Code != http.StatusOK || !strings.Contains(rrAcc.Body.String(), `"top-secret-once"`) || !strings.Contains(rrAcc.Body.String(), `"burned":true`) {
		t.Fatalf("expected burned reveal, got %d %s", rrAcc.Code, rrAcc.Body.String())
	}
	// Second access -> 404.
	if res := env.doJSON(t, http.MethodPost, "/api/rooms/"+room.Room.Code+"/items/"+addedText.Item.ID+"/access", nil, map[string]string{"X-Item-Password": "ItemPwd99"}); res.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after burn, got %d", res.Code)
	}

	// 2. Upload file and update policy via PATCH (uploader allowed, stranger denied).
	rrUp := env.uploadFile(t, room.Room.Code, "once.txt", []byte("one-time-file"), nil)
	var upResp AddItemResponse
	_ = json.Unmarshal(rrUp.Body.Bytes(), &upResp)

	one := 1
	if res := env.doJSON(t, http.MethodPatch, "/api/rooms/"+room.Room.Code+"/items/"+upResp.Item.ID, UpdateItemPolicyRequest{
		MaxAccess: &one,
	}, nil); res.Code != http.StatusForbidden {
		t.Fatalf("expected 403 stranger patch item, got %d", res.Code)
	}
	rrPatchItem := env.doJSON(t, http.MethodPatch, "/api/rooms/"+room.Room.Code+"/items/"+upResp.Item.ID, UpdateItemPolicyRequest{
		MaxAccess:    &one,
		DeletePolicy: "owner_only",
	}, map[string]string{"X-Item-Token": upResp.ItemToken})
	if rrPatchItem.Code != http.StatusOK {
		t.Fatalf("expected 200 uploader patch item, got %d: %s", rrPatchItem.Code, rrPatchItem.Body.String())
	}

	// First download returns X-Item-Burned: 1 and removes disk file; second returns 404.
	reqDl := httptest.NewRequest(http.MethodGet, "/api/rooms/"+room.Room.Code+"/items/"+upResp.Item.ID+"/download", nil)
	reqDl.RemoteAddr = "127.0.0.1:40000"
	dlRR := httptest.NewRecorder()
	env.router.ServeHTTP(dlRR, reqDl)
	if dlRR.Code != http.StatusOK || dlRR.Header().Get("X-Item-Burned") != "1" {
		t.Fatalf("expected 200 burned download, got %d burned=%q", dlRR.Code, dlRR.Header().Get("X-Item-Burned"))
	}
	reqDl2 := httptest.NewRequest(http.MethodGet, "/api/rooms/"+room.Room.Code+"/items/"+upResp.Item.ID+"/download", nil)
	reqDl2.RemoteAddr = "127.0.0.1:40000"
	dlRR2 := httptest.NewRecorder()
	env.router.ServeHTTP(dlRR2, reqDl2)
	if dlRR2.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after file burn, got %d", dlRR2.Code)
	}

	// 3. Per-item 'anyone' delete override works inside owner_only room.
	rrOwnerRoom := env.doJSON(t, http.MethodPost, "/api/rooms", CreateRoomRequest{DeleteMode: "owner_only"}, nil)
	var ownerRoom CreateRoomResponse
	_ = json.Unmarshal(rrOwnerRoom.Body.Bytes(), &ownerRoom)
	rrAny := env.doJSON(t, http.MethodPost, "/api/rooms/"+ownerRoom.Room.Code+"/items", AddItemRequest{
		Content:      "guest-can-delete",
		DeletePolicy: "anyone",
	}, map[string]string{"X-Manage-Token": ownerRoom.OwnerToken})
	var anyItem AddItemResponse
	_ = json.Unmarshal(rrAny.Body.Bytes(), &anyItem)
	if res := env.doJSON(t, http.MethodDelete, "/api/rooms/"+ownerRoom.Room.Code+"/items/"+anyItem.Item.ID, nil, nil); res.Code != http.StatusOK {
		t.Fatalf("expected 200 guest delete on anyone item, got %d", res.Code)
	}
}

func TestStaticSPAServingAndCSP(t *testing.T) {
	parentDir := t.TempDir()
	staticDir := filepath.Join(parentDir, "static")
	assetsDir := filepath.Join(staticDir, "assets")
	if err := os.MkdirAll(assetsDir, 0755); err != nil {
		t.Fatalf("mkdir assets: %v", err)
	}
	if err := os.WriteFile(filepath.Join(parentDir, "secret.txt"), []byte("top-secret"), 0600); err != nil {
		t.Fatalf("write secret: %v", err)
	}
	if err := os.WriteFile(filepath.Join(staticDir, "index.html"), []byte("<html><body>swanote-spa</body></html>"), 0644); err != nil {
		t.Fatalf("write index: %v", err)
	}
	if err := os.WriteFile(filepath.Join(assetsDir, "app.js"), []byte("console.log('ok')"), 0644); err != nil {
		t.Fatalf("write asset: %v", err)
	}

	env := newTestEnv(t, func(c *config.Config) {
		c.StaticDir = staticDir
		c.SiteURL = "https://clip.swanote.com"
	})
	router := NewRouter(env.cfg, env.store, env.limiter)

	// 1. SPA root and deep link return index.html with SPA CSP and no-cache.
	for _, p := range []string{"/", "/c/2345ABCD"} {
		req := httptest.NewRequest(http.MethodGet, p, nil)
		rr := httptest.NewRecorder()
		router.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK || !strings.Contains(rr.Body.String(), "swanote-spa") {
			t.Fatalf("GET %s expected index.html, got %d %q", p, rr.Code, rr.Body.String())
		}
		if rr.Header().Get("Cache-Control") != "no-cache" {
			t.Fatalf("GET %s expected Cache-Control=no-cache, got %q", p, rr.Header().Get("Cache-Control"))
		}
		if !strings.Contains(rr.Header().Get("Content-Security-Policy"), "default-src 'self'") {
			t.Fatalf("GET %s expected SPA CSP, got %q", p, rr.Header().Get("Content-Security-Policy"))
		}
	}

	// 2. Hashed asset returns immutable cache header.
	reqAsset := httptest.NewRequest(http.MethodGet, "/assets/app.js", nil)
	rrAsset := httptest.NewRecorder()
	router.ServeHTTP(rrAsset, reqAsset)
	if rrAsset.Code != http.StatusOK || !strings.Contains(rrAsset.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("expected immutable asset, got %d %q", rrAsset.Code, rrAsset.Header().Get("Cache-Control"))
	}

	// 3. API endpoints keep strict default-src 'none' CSP and no-store.
	reqAPI := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	rrAPI := httptest.NewRecorder()
	router.ServeHTTP(rrAPI, reqAPI)
	if rrAPI.Code != http.StatusOK || !strings.Contains(rrAPI.Header().Get("Content-Security-Policy"), "default-src 'none'") {
		t.Fatalf("expected strict API CSP, got %d %q", rrAPI.Code, rrAPI.Header().Get("Content-Security-Policy"))
	}
	if rrAPI.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("expected API no-store, got %q", rrAPI.Header().Get("Cache-Control"))
	}

	// 4. /api/network exposes configured SITE_URL.
	reqNet := httptest.NewRequest(http.MethodGet, "/api/network", nil)
	rrNet := httptest.NewRecorder()
	router.ServeHTTP(rrNet, reqNet)
	if rrNet.Code != http.StatusOK || !strings.Contains(rrNet.Body.String(), `"site_url":"https://clip.swanote.com"`) {
		t.Fatalf("expected site_url in /api/network, got %d %s", rrNet.Code, rrNet.Body.String())
	}

	// 5. Unknown API route returns 404 (not index.html).
	reqMissingAPI := httptest.NewRequest(http.MethodGet, "/api/unknown", nil)
	rrMissingAPI := httptest.NewRecorder()
	router.ServeHTTP(rrMissingAPI, reqMissingAPI)
	if rrMissingAPI.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown API route, got %d", rrMissingAPI.Code)
	}

	// 6. Path traversal never leaks parent secret.
	reqTrav := httptest.NewRequest(http.MethodGet, "/../secret.txt", nil)
	rrTrav := httptest.NewRecorder()
	router.ServeHTTP(rrTrav, reqTrav)
	if strings.Contains(rrTrav.Body.String(), "top-secret") {
		t.Fatalf("path traversal leaked parent file!")
	}
}
