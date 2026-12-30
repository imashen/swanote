package lan

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"log"
	"math/big"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gorilla/websocket"

	"clipboard-backend/internal/config"
	"clipboard-backend/internal/security"
)

const (
	maxFrameBytes    = 256 * 1024 // 256 KB
	maxClipboardSize = 128 * 1024 // 128 KB
	pingInterval     = 25 * time.Second
	pongWait         = 60 * time.Second
	writeWait        = 10 * time.Second
	rateWindow       = 10 * time.Second
	maxMsgsPerWindow = 60
)

var (
	aliasAdj  = []string{"Amber", "Mist", "Lake", "Paper", "Ink", "Tide", "Still", "Clear", "Calm", "Quiet"}
	aliasNoun = []string{"Swan", "Heron", "Crane", "Swift", "Gull", "Tern", "Wren", "Folio", "Reed", "Finch"}
)

type PeerInfo struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	DeviceType string `json:"device_type"`
	OS         string `json:"os"`
	Browser    string `json:"browser"`
	JoinedAt   int64  `json:"joined_at"`
}

type client struct {
	hub        *Hub
	conn       *websocket.Conn
	group      string
	info       PeerInfo
	send       chan []byte
	msgTimesMu sync.Mutex
	msgCount   int
	msgResetAt time.Time
	closeOnce  sync.Once
}

func (c *client) allowMsg() bool {
	c.msgTimesMu.Lock()
	defer c.msgTimesMu.Unlock()
	now := time.Now()
	if now.After(c.msgResetAt) {
		c.msgCount = 1
		c.msgResetAt = now.Add(rateWindow)
		return true
	}
	if c.msgCount >= maxMsgsPerWindow {
		return false
	}
	c.msgCount++
	return true
}

type Hub struct {
	cfg      config.Config
	mu       sync.RWMutex
	groups   map[string]map[string]*client
	upgrader websocket.Upgrader
}

func NewHub(cfg config.Config) *Hub {
	h := &Hub{
		cfg:    cfg,
		groups: make(map[string]map[string]*client),
	}
	h.upgrader = websocket.Upgrader{
		ReadBufferSize:  4096,
		WriteBufferSize: 4096,
		CheckOrigin: func(r *http.Request) bool {
			return security.IsAllowedOrigin(r.Header.Get("Origin"), r.Host, cfg.AllowedOrigins)
		},
	}
	return h
}

func groupForIP(ipStr string) string {
	ip := net.ParseIP(strings.TrimSpace(ipStr))
	if ip == nil {
		return "lan:local"
	}
	if security.IsPrivateOrLoopbackIP(ip) {
		return "lan:local"
	}
	return "pub:" + ip.String()
}

func randomAlias() string {
	adjIdx, err1 := rand.Int(rand.Reader, big.NewInt(int64(len(aliasAdj))))
	nounIdx, err2 := rand.Int(rand.Reader, big.NewInt(int64(len(aliasNoun))))
	numIdx, err3 := rand.Int(rand.Reader, big.NewInt(90))
	if err1 != nil || err2 != nil || err3 != nil {
		return "Swanote Peer"
	}
	return fmt.Sprintf("%s %s %d", aliasAdj[adjIdx.Int64()], aliasNoun[nounIdx.Int64()], 10+numIdx.Int64())
}

func sanitizeLabel(raw string, maxRunes int, fallback string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(raw) {
		if unicode.IsControl(r) {
			continue
		}
		b.WriteRune(r)
	}
	cleaned := strings.TrimSpace(b.String())
	if cleaned == "" {
		return fallback
	}
	if utf8.RuneCountInString(cleaned) > maxRunes {
		cleaned = string([]rune(cleaned)[:maxRunes])
	}
	return cleaned
}

func sanitizeDeviceType(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "mobile", "tablet", "desktop":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return "desktop"
	}
}

func (h *Hub) ServeWS(w http.ResponseWriter, r *http.Request) {
	if !security.IsAllowedOrigin(r.Header.Get("Origin"), r.Host, h.cfg.AllowedOrigins) {
		http.Error(w, "forbidden origin", http.StatusForbidden)
		return
	}

	conn, err := h.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	id, err := security.GenerateRandomHex(16)
	if err != nil {
		_ = conn.Close()
		return
	}

	ip := security.ClientIP(r, h.cfg.TrustProxy)
	group := groupForIP(ip)

	c := &client{
		hub:   h,
		conn:  conn,
		group: group,
		info: PeerInfo{
			ID:         id,
			Name:       randomAlias(),
			DeviceType: "desktop",
			OS:         "",
			Browser:    "",
			JoinedAt:   time.Now().UnixMilli(),
		},
		send:       make(chan []byte, 64),
		msgResetAt: time.Now().Add(rateWindow),
	}

	existingPeers := h.register(c)

	// Send welcome with self + currently online peers in the same network group.
	c.enqueue(map[string]any{
		"type":  "welcome",
		"self":  c.info,
		"peers": existingPeers,
	})

	h.broadcastExcept(c.group, c.info.ID, map[string]any{
		"type": "peer-joined",
		"peer": c.info,
	})

	go c.writePump()
	c.readPump()
}

func (h *Hub) register(c *client) []PeerInfo {
	h.mu.Lock()
	defer h.mu.Unlock()
	grp, ok := h.groups[c.group]
	if !ok {
		grp = make(map[string]*client)
		h.groups[c.group] = grp
	}
	peers := make([]PeerInfo, 0, len(grp))
	for _, other := range grp {
		peers = append(peers, other.info)
	}
	grp[c.info.ID] = c
	return peers
}

func (h *Hub) unregister(c *client) {
	h.mu.Lock()
	grp, ok := h.groups[c.group]
	if ok {
		if _, exists := grp[c.info.ID]; exists {
			delete(grp, c.info.ID)
			if len(grp) == 0 {
				delete(h.groups, c.group)
			}
		}
	}
	h.mu.Unlock()

	c.closeOnce.Do(func() {
		close(c.send)
		_ = c.conn.Close()
	})

	h.broadcastExcept(c.group, c.info.ID, map[string]any{
		"type": "peer-left",
		"id":   c.info.ID,
	})
}

func (h *Hub) broadcastExcept(group, excludeID string, payload any) {
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	h.mu.RLock()
	grp := h.groups[group]
	targets := make([]*client, 0, len(grp))
	for id, c := range grp {
		if id != excludeID {
			targets = append(targets, c)
		}
	}
	h.mu.RUnlock()

	for _, t := range targets {
		t.enqueueBytes(data)
	}
}

func (h *Hub) sendToPeer(group, targetID string, payload any) bool {
	data, err := json.Marshal(payload)
	if err != nil {
		return false
	}
	h.mu.RLock()
	var target *client
	if grp, ok := h.groups[group]; ok {
		target = grp[targetID]
	}
	h.mu.RUnlock()
	if target == nil {
		return false
	}
	target.enqueueBytes(data)
	return true
}

func (c *client) enqueue(payload any) {
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	c.enqueueBytes(data)
}

func (c *client) enqueueBytes(data []byte) {
	defer func() {
		_ = recover() // ignore send on closed channel during race teardown
	}()
	select {
	case c.send <- data:
	default:
		// Drop message if slow consumer queue is full to protect hub memory.
	}
}

type incomingMessage struct {
	Type       string          `json:"type"`
	To         string          `json:"to"`
	Name       string          `json:"name"`
	DeviceType string          `json:"device_type"`
	OS         string          `json:"os"`
	Browser    string          `json:"browser"`
	Text       string          `json:"text"`
	Data       json.RawMessage `json:"data"`
}

func (c *client) readPump() {
	defer c.hub.unregister(c)

	c.conn.SetReadLimit(maxFrameBytes)
	_ = c.conn.SetReadDeadline(time.Now().Add(pongWait))
	c.conn.SetPongHandler(func(string) error {
		return c.conn.SetReadDeadline(time.Now().Add(pongWait))
	})

	for {
		_, raw, err := c.conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseGoingAway, websocket.CloseAbnormalClosure, websocket.CloseNormalClosure) {
				log.Printf("lan ws close error: %v", err)
			}
			return
		}
		if !c.allowMsg() {
			continue
		}

		var msg incomingMessage
		if err := json.Unmarshal(raw, &msg); err != nil {
			continue
		}

		switch msg.Type {
		case "hello":
			c.hub.mu.Lock()
			c.info.DeviceType = sanitizeDeviceType(msg.DeviceType)
			c.info.OS = sanitizeLabel(msg.OS, 24, "")
			c.info.Browser = sanitizeLabel(msg.Browser, 24, "")
			if strings.TrimSpace(msg.Name) != "" {
				c.info.Name = sanitizeLabel(msg.Name, 32, c.info.Name)
			}
			updated := c.info
			c.hub.mu.Unlock()
			c.enqueue(map[string]any{"type": "peer-updated", "peer": updated})
			c.hub.broadcastExcept(c.group, updated.ID, map[string]any{"type": "peer-updated", "peer": updated})

		case "rename":
			c.hub.mu.Lock()
			c.info.Name = sanitizeLabel(msg.Name, 32, c.info.Name)
			updated := c.info
			c.hub.mu.Unlock()
			c.enqueue(map[string]any{"type": "peer-updated", "peer": updated})
			c.hub.broadcastExcept(c.group, updated.ID, map[string]any{"type": "peer-updated", "peer": updated})

		case "signal":
			if !security.ValidateHexID(msg.To) || len(msg.Data) == 0 {
				continue
			}
			// Always overwrite `from` with authentic server-assigned ID and scope to same network group.
			c.hub.sendToPeer(c.group, msg.To, map[string]any{
				"type": "signal",
				"from": c.info.ID,
				"data": msg.Data,
			})

		case "lan-clipboard":
			if len(msg.Text) == 0 || len(msg.Text) > maxClipboardSize {
				continue
			}
			c.hub.mu.RLock()
			fromInfo := c.info
			c.hub.mu.RUnlock()
			payload := map[string]any{
				"type":      "lan-clipboard",
				"from":      fromInfo.ID,
				"from_name": fromInfo.Name,
				"text":      msg.Text,
				"ts":        time.Now().UnixMilli(),
			}
			if msg.To != "" {
				if security.ValidateHexID(msg.To) {
					c.hub.sendToPeer(c.group, msg.To, payload)
				}
			} else {
				c.hub.broadcastExcept(c.group, fromInfo.ID, payload)
			}
		}
	}
}

func (c *client) writePump() {
	ticker := time.NewTicker(pingInterval)
	defer func() {
		ticker.Stop()
		c.closeOnce.Do(func() {
			_ = c.conn.Close()
		})
	}()

	for {
		select {
		case msg, ok := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if !ok {
				_ = c.conn.WriteMessage(websocket.CloseMessage, []byte{})
				return
			}
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}
