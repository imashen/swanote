package lan

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"clipboard-backend/internal/config"
)

func wsURL(srv *httptest.Server) string {
	return "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/ws"
}

func dialPeer(t *testing.T, url string, headers http.Header) (*websocket.Conn, map[string]any) {
	t.Helper()
	conn, resp, err := websocket.DefaultDialer.Dial(url, headers)
	if err != nil {
		if resp != nil {
			t.Fatalf("dial failed status=%d err=%v", resp.StatusCode, err)
		}
		t.Fatalf("dial failed: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	var welcome map[string]any
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if err := conn.ReadJSON(&welcome); err != nil {
		t.Fatalf("read welcome: %v", err)
	}
	if welcome["type"] != "welcome" {
		t.Fatalf("expected welcome, got %v", welcome)
	}
	return conn, welcome
}

func readMsg(t *testing.T, conn *websocket.Conn) map[string]any {
	t.Helper()
	var msg map[string]any
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if err := conn.ReadJSON(&msg); err != nil {
		t.Fatalf("read msg: %v", err)
	}
	return msg
}

func TestHubDiscoverySignalRenameAndClipboard(t *testing.T) {
	cfg := config.Config{AllowedOrigins: []string{"http://localhost:5173"}}
	hub := NewHub(cfg)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/ws", hub.ServeWS)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	// Untrusted external origin is rejected with 403.
	hdrEvil := http.Header{}
	hdrEvil.Set("Origin", "https://evil.example.com")
	_, resp, err := websocket.DefaultDialer.Dial(wsURL(srv), hdrEvil)
	if err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for evil origin, got resp=%v err=%v", resp, err)
	}

	// Connect peer A and peer B on same loopback/LAN group.
	cA, wA := dialPeer(t, wsURL(srv), nil)
	idA := wA["self"].(map[string]any)["id"].(string)

	cB, wB := dialPeer(t, wsURL(srv), nil)
	idB := wB["self"].(map[string]any)["id"].(string)

	// Peer A sees peer-joined for B.
	joined := readMsg(t, cA)
	if joined["type"] != "peer-joined" {
		t.Fatalf("expected peer-joined, got %v", joined)
	}

	// Peer B renames itself; A receives peer-updated.
	if err := cB.WriteJSON(map[string]any{"type": "rename", "name": "My iPhone\n\x00"}); err != nil {
		t.Fatalf("write rename: %v", err)
	}
	updB := readMsg(t, cB)
	updA := readMsg(t, cA)
	if updB["type"] != "peer-updated" || updA["type"] != "peer-updated" {
		t.Fatalf("expected peer-updated, got B=%v A=%v", updB, updA)
	}
	if updA["peer"].(map[string]any)["name"].(string) != "My iPhone" {
		t.Fatalf("expected sanitized name, got %v", updA["peer"])
	}

	// Peer A sends WebRTC signal to B; spoofed `from` must be overwritten by server.
	if err := cA.WriteJSON(map[string]any{
		"type": "signal",
		"to":   idB,
		"from": "spoofed-id",
		"data": map[string]any{"sdp": "fake-offer"},
	}); err != nil {
		t.Fatalf("write signal: %v", err)
	}
	sig := readMsg(t, cB)
	if sig["type"] != "signal" || sig["from"] != idA {
		t.Fatalf("expected authentic from=%s, got %v", idA, sig)
	}

	// Peer A broadcasts lan-clipboard; B receives it.
	if err := cA.WriteJSON(map[string]any{
		"type": "lan-clipboard",
		"text": "instant lan text",
	}); err != nil {
		t.Fatalf("write clipboard: %v", err)
	}
	clip := readMsg(t, cB)
	if clip["type"] != "lan-clipboard" || clip["from"] != idA || clip["text"] != "instant lan text" {
		t.Fatalf("unexpected lan-clipboard: %v", clip)
	}

	// Peer B closes; A receives peer-left.
	_ = cB.Close()
	left := readMsg(t, cA)
	if left["type"] != "peer-left" || left["id"] != idB {
		t.Fatalf("expected peer-left for %s, got %v", idB, left)
	}
}

func TestHubCrossGroupIsolation(t *testing.T) {
	cfg := config.Config{AllowedOrigins: []string{"http://localhost:5173"}}
	hub := NewHub(cfg)

	// Verify public IPs are placed in separate groups from LAN and each other.
	if g1, g2 := groupForIP("203.0.113.1"), groupForIP("203.0.113.2"); g1 == g2 {
		t.Fatalf("expected different public IP groups, got %s == %s", g1, g2)
	}
	if gLan, gLoop := groupForIP("192.168.1.50"), groupForIP("127.0.0.1"); gLan != gLoop {
		t.Fatalf("expected LAN and loopback to share group, got %s vs %s", gLan, gLoop)
	}
	if gPub, gLan := groupForIP("203.0.113.1"), groupForIP("192.168.1.50"); gPub == gLan {
		t.Fatalf("expected public and LAN groups to differ")
	}

	// Direct hub isolation test with two fake clients in distinct groups.
	cPub := &client{hub: hub, group: "pub:203.0.113.1", info: PeerInfo{ID: "00000000000000000000000000000001"}, send: make(chan []byte, 4)}
	cLan := &client{hub: hub, group: "lan:local", info: PeerInfo{ID: "00000000000000000000000000000002"}, send: make(chan []byte, 4)}
	hub.register(cPub)
	hub.register(cLan)

	if ok := hub.sendToPeer(cLan.group, cPub.info.ID, map[string]string{"type": "signal"}); ok {
		t.Fatalf("expected cross-group signal to be blocked")
	}
}
