package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"clipboard-backend/internal/config"
	"clipboard-backend/internal/db"
	"clipboard-backend/internal/security"
)

type Handler struct {
	cfg     config.Config
	store   *db.Store
	limiter *security.RateLimiter
	nowFn   func() time.Time
}

func NewHandler(cfg config.Config, store *db.Store, limiter *security.RateLimiter) *Handler {
	return &Handler{
		cfg:     cfg,
		store:   store,
		limiter: limiter,
		nowFn:   time.Now,
	}
}

// DTOs never expose hashes or filesystem paths.
type RoomDTO struct {
	Code              string `json:"code"`
	WriteMode         string `json:"write_mode"`
	DeleteMode        string `json:"delete_mode"`
	PasswordProtected bool   `json:"password_protected"`
	TotalBytes        int64  `json:"total_bytes"`
	MaxRoomBytes      int64  `json:"max_room_bytes"`
	HasContent        bool   `json:"has_content"`
	EmptyExpiresAt    int64  `json:"empty_expires_at"`
	CreatedAt         int64  `json:"created_at"`
	ExpiresAt         int64  `json:"expires_at"`
}

type ItemDTO struct {
	ID                string `json:"id"`
	Kind              string `json:"kind"`
	Content           string `json:"content,omitempty"`
	FileName          string `json:"file_name,omitempty"`
	MimeType          string `json:"mime_type,omitempty"`
	SizeBytes         int64  `json:"size_bytes"`
	DeletePolicy      string `json:"delete_policy"`
	PasswordProtected bool   `json:"password_protected"`
	MaxAccess         int    `json:"max_access"`
	AccessCount       int    `json:"access_count"`
	Pinned            bool   `json:"pinned"`
	ContentLocked     bool   `json:"content_locked,omitempty"`
	CreatedAt         int64  `json:"created_at"`
}

type RoomPermissions struct {
	IsOwner       bool `json:"is_owner"`
	CanWrite      bool `json:"can_write"`
	CanDeleteRoom bool `json:"can_delete_room"`
}

type CreateRoomRequest struct {
	WriteMode   string `json:"write_mode"`
	DeleteMode  string `json:"delete_mode"`
	Password    string `json:"password"`
	InitialText string `json:"initial_text"`
}

type CreateRoomResponse struct {
	Room       RoomDTO  `json:"room"`
	OwnerToken string   `json:"owner_token"`
	Item       *ItemDTO `json:"item,omitempty"`
	ItemToken  string   `json:"item_token,omitempty"`
}

type GetRoomResponse struct {
	Room        RoomDTO         `json:"room"`
	Items       []ItemDTO       `json:"items"`
	Permissions RoomPermissions `json:"permissions"`
	ServerTime  int64           `json:"server_time"`
}

type AddItemRequest struct {
	Content      string `json:"content"`
	DeletePolicy string `json:"delete_policy"`
	Password     string `json:"password"`
	MaxAccess    int    `json:"max_access"`
	Pinned       bool   `json:"pinned"`
}

type UpdateItemPolicyRequest struct {
	DeletePolicy  string `json:"delete_policy"`
	MaxAccess     *int   `json:"max_access"`
	Pinned        *bool  `json:"pinned"`
	Password      string `json:"password"`
	ClearPassword bool   `json:"clear_password"`
}

type AddItemResponse struct {
	Item       ItemDTO `json:"item"`
	ItemToken  string  `json:"item_token"`
	TotalBytes int64   `json:"total_bytes"`
	ExpiresAt  int64   `json:"expires_at"`
}

type UpdateRoomSettingsRequest struct {
	WriteMode     string `json:"write_mode"`
	DeleteMode    string `json:"delete_mode"`
	Password      string `json:"password"`
	ClearPassword bool   `json:"clear_password"`
}

func (h *Handler) toRoomDTO(r *db.Room) RoomDTO {
	return RoomDTO{
		Code:              r.Code,
		WriteMode:         r.WriteMode,
		DeleteMode:        r.DeleteMode,
		PasswordProtected: r.PasswordHash != "",
		TotalBytes:        r.TotalBytes,
		MaxRoomBytes:      h.cfg.MaxRoomBytes,
		HasContent:        r.HasContent,
		EmptyExpiresAt:    r.EmptyExpiresAt,
		CreatedAt:         r.CreatedAt,
		ExpiresAt:         r.ExpiresAt,
	}
}

func toItemDTO(it *db.Item, redactLocked bool) ItemDTO {
	dp := it.DeletePolicy
	if dp == "" {
		dp = "inherit"
	}
	locked := redactLocked && it.Kind == "text" && (it.PasswordHash != "" || it.MaxAccess > 0)
	content := it.Content
	if locked {
		content = ""
	}
	return ItemDTO{
		ID:                it.ID,
		Kind:              it.Kind,
		Content:           content,
		FileName:          it.FileName,
		MimeType:          it.MimeType,
		SizeBytes:         it.SizeBytes,
		DeletePolicy:      dp,
		PasswordProtected: it.PasswordHash != "",
		MaxAccess:         it.MaxAccess,
		AccessCount:       it.AccessCount,
		Pinned:            it.Pinned,
		ContentLocked:     locked,
		CreatedAt:         it.CreatedAt,
	}
}

func validateDeletePolicy(raw string) (string, bool) {
	if raw == "" {
		return "inherit", true
	}
	switch raw {
	case "inherit", "owner_only", "anyone":
		return raw, true
	default:
		return "", false
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, code string, msg string) {
	writeJSON(w, status, map[string]string{
		"error":   code,
		"message": msg,
	})
}

func (h *Handler) Health(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *Handler) NetworkInfo(w http.ResponseWriter, r *http.Request) {
	ips := security.LocalLANIPs()
	if ips == nil {
		ips = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"lan_ips":  ips,
		"site_url": h.cfg.SiteURL,
	})
}

func (h *Handler) CreateRoom(w http.ResponseWriter, r *http.Request) {
	ip := security.ClientIP(r, h.cfg.TrustProxy)
	if !h.limiter.AllowWrite(ip) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "请求过于频繁，请稍后再试")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, h.cfg.MaxTextBytes+16*1024)
	var req CreateRoomRequest
	if r.ContentLength != 0 {
		dec := json.NewDecoder(r.Body)
		dec.DisallowUnknownFields()
		if err := dec.Decode(&req); err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				writeError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "内容超出大小限制")
				return
			}
			writeError(w, http.StatusBadRequest, "invalid_json", "请求格式不正确")
			return
		}
	}

	writeMode := req.WriteMode
	if writeMode == "" {
		writeMode = "collaborative"
	}
	if writeMode != "collaborative" && writeMode != "owner_only" {
		writeError(w, http.StatusBadRequest, "invalid_write_mode", "无效的写入权限设置")
		return
	}

	deleteMode := req.DeleteMode
	if deleteMode == "" {
		deleteMode = "owner_only"
	}
	if deleteMode != "owner_only" && deleteMode != "anyone" {
		writeError(w, http.StatusBadRequest, "invalid_delete_mode", "无效的删除权限设置")
		return
	}

	var passwordHash string
	if req.Password != "" {
		if len(req.Password) > 72 {
			writeError(w, http.StatusBadRequest, "password_too_long", "密码长度不能超过 72 字节")
			return
		}
		var err error
		passwordHash, err = security.HashPassword(req.Password)
		if err != nil {
			log.Printf("hash password error: %v", err)
			writeError(w, http.StatusInternalServerError, "internal_error", "服务器内部错误")
			return
		}
	}

	if int64(len(req.InitialText)) > h.cfg.MaxTextBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "text_too_large", "初始文本超出大小限制")
		return
	}

	roomID, err := security.GenerateRandomHex(16)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "无法生成房间 ID")
		return
	}
	ownerToken, err := security.GenerateRandomHex(32)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "无法生成管理令牌")
		return
	}

	now := h.nowFn()
	nowMs := now.UnixMilli()
	expiresAt := now.Add(h.cfg.RoomTTL).UnixMilli()
	emptyExpiresAt := now.Add(h.cfg.EmptyRoomTTL).UnixMilli()

	var room db.Room
	var created bool
	for attempt := 0; attempt < 5; attempt++ {
		code, genErr := security.GenerateShareCode(security.ShareCodeLength)
		if genErr != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "无法生成分享码")
			return
		}
		room = db.Room{
			ID:             roomID,
			Code:           code,
			OwnerTokenHash: security.HashToken(ownerToken),
			PasswordHash:   passwordHash,
			WriteMode:      writeMode,
			DeleteMode:     deleteMode,
			TotalBytes:     0,
			HasContent:     false,
			EmptyExpiresAt: emptyExpiresAt,
			CreatedAt:      nowMs,
			ExpiresAt:      expiresAt,
		}
		err = h.store.CreateRoom(r.Context(), room)
		if err == nil {
			created = true
			break
		}
		if !errors.Is(err, db.ErrCodeCollision) {
			log.Printf("create room db error: %v", err)
			writeError(w, http.StatusInternalServerError, "internal_error", "创建剪切板失败")
			return
		}
	}
	if !created {
		writeError(w, http.StatusServiceUnavailable, "code_generation_failed", "分享码生成繁忙，请重试")
		return
	}

	resp := CreateRoomResponse{
		Room:       h.toRoomDTO(&room),
		OwnerToken: ownerToken,
	}

	if req.InitialText != "" {
		itemID, err := security.GenerateRandomHex(16)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "无法生成条目 ID")
			return
		}
		itemToken, err := security.GenerateRandomHex(32)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "无法生成条目令牌")
			return
		}
		item := db.Item{
			ID:            itemID,
			RoomID:        room.ID,
			Kind:          "text",
			Content:       req.InitialText,
			SizeBytes:     int64(len(req.InitialText)),
			ItemTokenHash: security.HashToken(itemToken),
			CreatedAt:     nowMs,
		}
		newTotal, newExp, err := h.store.AddItemAtomic(r.Context(), room.ID, nowMs, h.cfg.RoomTTL.Milliseconds(), h.cfg.MaxRoomBytes, item)
		if err != nil {
			log.Printf("add initial item error: %v", err)
			writeError(w, http.StatusInternalServerError, "internal_error", "保存初始内容失败")
			return
		}
		room.TotalBytes = newTotal
		room.HasContent = true
		room.ExpiresAt = newExp
		resp.Room = h.toRoomDTO(&room)
		dto := toItemDTO(&item, false)
		resp.Item = &dto
		resp.ItemToken = itemToken
	}

	writeJSON(w, http.StatusCreated, resp)
}

func (h *Handler) resolveActiveRoom(w http.ResponseWriter, r *http.Request, isWrite bool) (*db.Room, bool, bool) {
	ip := security.ClientIP(r, h.cfg.TrustProxy)
	if h.limiter.IsBlocked(ip) {
		writeError(w, http.StatusTooManyRequests, "too_many_misses", "无效尝试过多，请稍后再试")
		return nil, false, false
	}
	if isWrite {
		if !h.limiter.AllowWrite(ip) {
			writeError(w, http.StatusTooManyRequests, "rate_limited", "操作过于频繁，请稍后再试")
			return nil, false, false
		}
	} else {
		if !h.limiter.AllowRead(ip) {
			writeError(w, http.StatusTooManyRequests, "rate_limited", "请求过于频繁，请稍后再试")
			return nil, false, false
		}
	}

	code, ok := security.NormalizeShareCode(r.PathValue("code"))
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid_code", "分享码格式不正确（应为 8 位字符）")
		return nil, false, false
	}

	nowMs := h.nowFn().UnixMilli()
	room, err := h.store.GetActiveRoomByCode(r.Context(), code, nowMs)
	if errors.Is(err, db.ErrNotFound) {
		h.limiter.RecordMiss(ip)
		writeError(w, http.StatusNotFound, "room_not_found", "剪切板不存在或已过期销毁")
		return nil, false, false
	}
	if err != nil {
		log.Printf("get active room error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return nil, false, false
	}

	manageToken := strings.TrimSpace(r.Header.Get("X-Manage-Token"))
	isOwner := security.VerifyTokenHash(manageToken, room.OwnerTokenHash)

	if room.PasswordHash != "" && !isOwner {
		pwd := r.Header.Get("X-Room-Password")
		if !security.VerifyPassword(pwd, room.PasswordHash) {
			writeJSON(w, http.StatusUnauthorized, map[string]any{
				"error":              "password_required",
				"message":            "该剪切板已设置访问密码",
				"password_protected": true,
			})
			return nil, false, false
		}
	}

	return room, isOwner, true
}

func (h *Handler) GetRoom(w http.ResponseWriter, r *http.Request) {
	room, isOwner, ok := h.resolveActiveRoom(w, r, false)
	if !ok {
		return
	}

	items, err := h.store.ListItemsByRoom(r.Context(), room.ID)
	if err != nil {
		log.Printf("list items error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "获取内容失败")
		return
	}

	dtos := make([]ItemDTO, 0, len(items))
	for i := range items {
		dtos = append(dtos, toItemDTO(&items[i], true))
	}

	perms := RoomPermissions{
		IsOwner:       isOwner,
		CanWrite:      isOwner || room.WriteMode == "collaborative",
		CanDeleteRoom: isOwner || room.DeleteMode == "anyone",
	}

	writeJSON(w, http.StatusOK, GetRoomResponse{
		Room:        h.toRoomDTO(room),
		Items:       dtos,
		Permissions: perms,
		ServerTime:  h.nowFn().UnixMilli(),
	})
}

func (h *Handler) DeleteRoom(w http.ResponseWriter, r *http.Request) {
	room, isOwner, ok := h.resolveActiveRoom(w, r, true)
	if !ok {
		return
	}

	if room.DeleteMode == "owner_only" && !isOwner {
		writeError(w, http.StatusForbidden, "forbidden", "仅创建者可以销毁此剪切板")
		return
	}

	if err := h.store.DeleteRoom(r.Context(), room.ID); err != nil {
		if errors.Is(err, db.ErrNotFound) {
			writeError(w, http.StatusNotFound, "room_not_found", "剪切板不存在或已过期销毁")
			return
		}
		log.Printf("delete room error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "销毁失败")
		return
	}

	if dir, safe := security.SafeJoinUnder(h.cfg.UploadDir, room.ID); safe {
		_ = os.RemoveAll(dir)
	}

	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (h *Handler) ReleaseEmptyRoom(w http.ResponseWriter, r *http.Request) {
	room, isOwner, ok := h.resolveActiveRoom(w, r, true)
	if !ok {
		return
	}
	if !isOwner {
		writeError(w, http.StatusForbidden, "forbidden", "仅创建者可以释放空剪切板")
		return
	}

	released, err := h.store.ReleaseEmptyRoom(r.Context(), room.ID)
	if err != nil {
		log.Printf("release empty room error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "释放空剪切板失败")
		return
	}
	if released {
		if dir, safe := security.SafeJoinUnder(h.cfg.UploadDir, room.ID); safe {
			_ = os.RemoveAll(dir)
		}
	}
	writeJSON(w, http.StatusOK, map[string]bool{"released": released})
}

func (h *Handler) UpdateRoomSettings(w http.ResponseWriter, r *http.Request) {
	room, isOwner, ok := h.resolveActiveRoom(w, r, true)
	if !ok {
		return
	}
	if !isOwner {
		writeError(w, http.StatusForbidden, "forbidden", "仅创建者可以修改权限或密码")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	var req UpdateRoomSettingsRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "请求格式不正确")
		return
	}

	writeMode := room.WriteMode
	if req.WriteMode != "" {
		if req.WriteMode != "collaborative" && req.WriteMode != "owner_only" {
			writeError(w, http.StatusBadRequest, "invalid_write_mode", "无效的写入权限设置")
			return
		}
		writeMode = req.WriteMode
	}

	deleteMode := room.DeleteMode
	if req.DeleteMode != "" {
		if req.DeleteMode != "owner_only" && req.DeleteMode != "anyone" {
			writeError(w, http.StatusBadRequest, "invalid_delete_mode", "无效的删除权限设置")
			return
		}
		deleteMode = req.DeleteMode
	}

	var pwdHashPtr *string
	if req.ClearPassword {
		empty := ""
		pwdHashPtr = &empty
	} else if req.Password != "" {
		if len(req.Password) > 72 {
			writeError(w, http.StatusBadRequest, "password_too_long", "密码长度不能超过 72 字节")
			return
		}
		hashed, err := security.HashPassword(req.Password)
		if err != nil {
			log.Printf("hash password error: %v", err)
			writeError(w, http.StatusInternalServerError, "internal_error", "服务器内部错误")
			return
		}
		pwdHashPtr = &hashed
	}

	if err := h.store.UpdateRoomSettings(r.Context(), room.ID, writeMode, deleteMode, pwdHashPtr); err != nil {
		log.Printf("update room settings error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "更新设置失败")
		return
	}

	room.WriteMode = writeMode
	room.DeleteMode = deleteMode
	if pwdHashPtr != nil {
		room.PasswordHash = *pwdHashPtr
	}

	writeJSON(w, http.StatusOK, map[string]RoomDTO{"room": h.toRoomDTO(room)})
}

func (h *Handler) AddItem(w http.ResponseWriter, r *http.Request) {
	room, isOwner, ok := h.resolveActiveRoom(w, r, true)
	if !ok {
		return
	}

	if room.WriteMode == "owner_only" && !isOwner {
		writeError(w, http.StatusForbidden, "forbidden", "仅创建者可以向此剪切板添加内容")
		return
	}

	ct := r.Header.Get("Content-Type")
	mediaType, _, err := mime.ParseMediaType(ct)
	if err != nil {
		mediaType = "application/json"
	}

	if mediaType == "multipart/form-data" {
		h.handleUploadFile(w, r, room)
		return
	}
	if mediaType == "application/json" {
		h.handleAddText(w, r, room)
		return
	}

	writeError(w, http.StatusUnsupportedMediaType, "unsupported_media_type", "不支持的内容类型")
}

func (h *Handler) handleAddText(w http.ResponseWriter, r *http.Request, room *db.Room) {
	r.Body = http.MaxBytesReader(w, r.Body, h.cfg.MaxTextBytes+16*1024)
	var req AddItemRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "text_too_large", "文本超出大小限制")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_json", "请求格式不正确")
		return
	}

	if len(req.Content) == 0 {
		writeError(w, http.StatusBadRequest, "empty_content", "内容不能为空")
		return
	}
	if int64(len(req.Content)) > h.cfg.MaxTextBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "text_too_large", "文本超出大小限制（最大 512 KB）")
		return
	}

	deletePolicy, ok := validateDeletePolicy(req.DeletePolicy)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid_delete_policy", "无效的条目删除权限")
		return
	}
	if req.MaxAccess < 0 || req.MaxAccess > 100 {
		writeError(w, http.StatusBadRequest, "invalid_max_access", "访问次数限制须在 0~100 之间")
		return
	}
	var itemPwdHash string
	if req.Password != "" {
		if len(req.Password) > 72 {
			writeError(w, http.StatusBadRequest, "password_too_long", "条目密码长度不能超过 72 字节")
			return
		}
		var err error
		itemPwdHash, err = security.HashPassword(req.Password)
		if err != nil {
			log.Printf("hash item password error: %v", err)
			writeError(w, http.StatusInternalServerError, "internal_error", "服务器内部错误")
			return
		}
	}

	itemID, err := security.GenerateRandomHex(16)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "无法生成条目 ID")
		return
	}
	itemToken, err := security.GenerateRandomHex(32)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "无法生成条目令牌")
		return
	}

	nowMs := h.nowFn().UnixMilli()
	item := db.Item{
		ID:            itemID,
		RoomID:        room.ID,
		Kind:          "text",
		Content:       req.Content,
		SizeBytes:     int64(len(req.Content)),
		ItemTokenHash: security.HashToken(itemToken),
		DeletePolicy:  deletePolicy,
		PasswordHash:  itemPwdHash,
		MaxAccess:     req.MaxAccess,
		Pinned:        req.Pinned,
		CreatedAt:     nowMs,
	}

	newTotal, newExp, err := h.store.AddItemAtomic(r.Context(), room.ID, nowMs, h.cfg.RoomTTL.Milliseconds(), h.cfg.MaxRoomBytes, item)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "room_not_found", "剪切板已过期或被删除")
		return
	}
	if errors.Is(err, db.ErrQuotaExceeded) {
		writeError(w, http.StatusRequestEntityTooLarge, "quota_exceeded", "剪切板存储空间已满（上限 50 MB）")
		return
	}
	if err != nil {
		log.Printf("add text item error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "保存文本失败")
		return
	}

	writeJSON(w, http.StatusCreated, AddItemResponse{
		Item:       toItemDTO(&item, true),
		ItemToken:  itemToken,
		TotalBytes: newTotal,
		ExpiresAt:  newExp,
	})
}

func (h *Handler) handleUploadFile(w http.ResponseWriter, r *http.Request, room *db.Room) {
	r.Body = http.MaxBytesReader(w, r.Body, h.cfg.MaxFileBytes+64*1024)
	if err := r.ParseMultipartForm(4 * 1024 * 1024); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "文件超出大小限制（最大 10 MB）")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_multipart", "文件上传请求格式不正确")
		return
	}
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()

	src, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "missing_file", "未找到上传的文件")
		return
	}
	defer src.Close()

	if header.Size > h.cfg.MaxFileBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "文件超出大小限制（最大 10 MB）")
		return
	}

	itemID, err := security.GenerateRandomHex(16)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "无法生成条目 ID")
		return
	}
	itemToken, err := security.GenerateRandomHex(32)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "无法生成条目令牌")
		return
	}

	relPath := filepath.Join(room.ID, itemID+".bin")
	fullPath, safe := security.SafeJoinUnder(h.cfg.UploadDir, relPath)
	if !safe {
		writeError(w, http.StatusInternalServerError, "internal_error", "存储路径校验失败")
		return
	}

	roomDir := filepath.Dir(fullPath)
	if err := os.MkdirAll(roomDir, 0700); err != nil {
		log.Printf("mkdir upload room dir error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "无法创建存储目录")
		return
	}

	tmpPath := fullPath + ".tmp"
	dst, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
	if err != nil {
		log.Printf("open temp upload file error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "无法保存文件")
		return
	}

	// Copy at most MaxFileBytes + 1 to detect oversized files accurately.
	written, err := io.Copy(dst, io.LimitReader(src, h.cfg.MaxFileBytes+1))
	closeErr := dst.Close()
	if err != nil || closeErr != nil {
		_ = os.Remove(tmpPath)
		writeError(w, http.StatusInternalServerError, "internal_error", "写入文件失败")
		return
	}
	if written > h.cfg.MaxFileBytes {
		_ = os.Remove(tmpPath)
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "文件超出大小限制（最大 10 MB）")
		return
	}
	if written == 0 {
		_ = os.Remove(tmpPath)
		writeError(w, http.StatusBadRequest, "empty_file", "不能上传空文件")
		return
	}

	if err := os.Rename(tmpPath, fullPath); err != nil {
		_ = os.Remove(tmpPath)
		writeError(w, http.StatusInternalServerError, "internal_error", "完成文件保存失败")
		return
	}

	// Sniff mime type from the first 512 bytes for display metadata only.
	mimeType := "application/octet-stream"
	if f, err := os.Open(fullPath); err == nil {
		buf := make([]byte, 512)
		n, _ := f.Read(buf)
		_ = f.Close()
		if n > 0 {
			mimeType = http.DetectContentType(buf[:n])
		}
	}

	deletePolicy, ok := validateDeletePolicy(strings.TrimSpace(r.FormValue("delete_policy")))
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid_delete_policy", "无效的条目删除权限")
		return
	}
	maxAccess := 0
	if rawMax := strings.TrimSpace(r.FormValue("max_access")); rawMax != "" {
		parsed, convErr := strconv.Atoi(rawMax)
		if convErr != nil || parsed < 0 || parsed > 100 {
			writeError(w, http.StatusBadRequest, "invalid_max_access", "访问次数限制须在 0~100 之间")
			return
		}
		maxAccess = parsed
	}
	pinned := r.FormValue("pinned") == "1" || r.FormValue("pinned") == "true"
	var itemPwdHash string
	if pwd := r.FormValue("password"); pwd != "" {
		if len(pwd) > 72 {
			writeError(w, http.StatusBadRequest, "password_too_long", "文件密码长度不能超过 72 字节")
			return
		}
		var hashErr error
		itemPwdHash, hashErr = security.HashPassword(pwd)
		if hashErr != nil {
			log.Printf("hash file password error: %v", hashErr)
			writeError(w, http.StatusInternalServerError, "internal_error", "服务器内部错误")
			return
		}
	}

	safeName := security.SanitizeFilename(header.Filename)
	nowMs := h.nowFn().UnixMilli()
	item := db.Item{
		ID:            itemID,
		RoomID:        room.ID,
		Kind:          "file",
		FileName:      safeName,
		MimeType:      mimeType,
		FilePath:      relPath,
		SizeBytes:     written,
		ItemTokenHash: security.HashToken(itemToken),
		DeletePolicy:  deletePolicy,
		PasswordHash:  itemPwdHash,
		MaxAccess:     maxAccess,
		Pinned:        pinned,
		CreatedAt:     nowMs,
	}

	newTotal, newExp, err := h.store.AddItemAtomic(r.Context(), room.ID, nowMs, h.cfg.RoomTTL.Milliseconds(), h.cfg.MaxRoomBytes, item)
	if err != nil {
		_ = os.Remove(fullPath)
		if errors.Is(err, db.ErrNotFound) {
			writeError(w, http.StatusNotFound, "room_not_found", "剪切板已过期或被删除")
			return
		}
		if errors.Is(err, db.ErrQuotaExceeded) {
			writeError(w, http.StatusRequestEntityTooLarge, "quota_exceeded", "剪切板存储空间已满（上限 50 MB）")
			return
		}
		log.Printf("add file item db error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "保存文件记录失败")
		return
	}

	writeJSON(w, http.StatusCreated, AddItemResponse{
		Item:       toItemDTO(&item, false),
		ItemToken:  itemToken,
		TotalBytes: newTotal,
		ExpiresAt:  newExp,
	})
}

func (h *Handler) DownloadItem(w http.ResponseWriter, r *http.Request) {
	room, _, ok := h.resolveActiveRoom(w, r, false)
	if !ok {
		return
	}

	itemID := r.PathValue("itemId")
	if !security.ValidateHexID(itemID) {
		writeError(w, http.StatusBadRequest, "invalid_item_id", "条目 ID 格式不正确")
		return
	}

	item, err := h.store.GetItemInRoom(r.Context(), room.ID, itemID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "item_not_found", "文件不存在")
		return
	}
	if err != nil {
		log.Printf("get item for download error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "获取文件失败")
		return
	}

	if item.Kind != "file" {
		writeError(w, http.StatusBadRequest, "not_a_file", "该条目不是文件")
		return
	}

	if item.PasswordHash != "" {
		itemPwd := r.Header.Get("X-Item-Password")
		if !security.VerifyPassword(itemPwd, item.PasswordHash) {
			writeJSON(w, http.StatusUnauthorized, map[string]any{
				"error":              "item_password_required",
				"message":            "该文件已设置独立访问密码",
				"password_protected": true,
			})
			return
		}
	}

	fullPath, safe := security.SafeJoinUnder(h.cfg.UploadDir, item.FilePath)
	if !safe {
		writeError(w, http.StatusNotFound, "item_not_found", "文件不存在")
		return
	}

	f, err := os.Open(fullPath)
	if err != nil {
		writeError(w, http.StatusNotFound, "item_not_found", "文件不存在或已被清理")
		return
	}
	defer f.Close()

	_, burned, err := h.store.ConsumeItemAccessAtomic(r.Context(), room.ID, item.ID)
	if errors.Is(err, db.ErrAccessExhausted) {
		writeError(w, http.StatusGone, "access_exhausted", "文件下载次数已用尽并已销毁")
		return
	}
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "item_not_found", "文件不存在或已销毁")
		return
	}
	if err != nil {
		log.Printf("consume file access error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "获取文件失败")
		return
	}

	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", security.FormatContentDisposition(item.FileName))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Length", fmt.Sprintf("%d", item.SizeBytes))
	if burned {
		w.Header().Set("X-Item-Burned", "1")
	}
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, f)

	if burned {
		_ = f.Close()
		_ = os.Remove(fullPath)
	}
}

func (h *Handler) AccessTextItem(w http.ResponseWriter, r *http.Request) {
	room, _, ok := h.resolveActiveRoom(w, r, false)
	if !ok {
		return
	}

	itemID := r.PathValue("itemId")
	if !security.ValidateHexID(itemID) {
		writeError(w, http.StatusBadRequest, "invalid_item_id", "条目 ID 格式不正确")
		return
	}

	item, err := h.store.GetItemInRoom(r.Context(), room.ID, itemID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "item_not_found", "条目不存在或已销毁")
		return
	}
	if err != nil {
		log.Printf("get item for access error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "读取失败")
		return
	}
	if item.Kind != "text" {
		writeError(w, http.StatusBadRequest, "not_text", "该条目不是文本")
		return
	}

	if item.PasswordHash != "" {
		itemPwd := r.Header.Get("X-Item-Password")
		if !security.VerifyPassword(itemPwd, item.PasswordHash) {
			writeJSON(w, http.StatusUnauthorized, map[string]any{
				"error":              "item_password_required",
				"message":            "该条目已设置独立访问密码",
				"password_protected": true,
			})
			return
		}
	}

	updated, burned, err := h.store.ConsumeItemAccessAtomic(r.Context(), room.ID, item.ID)
	if errors.Is(err, db.ErrAccessExhausted) {
		writeError(w, http.StatusGone, "access_exhausted", "该条目访问次数已用尽并已销毁")
		return
	}
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "item_not_found", "条目不存在或已销毁")
		return
	}
	if err != nil {
		log.Printf("consume text access error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "读取失败")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"content":      updated.Content,
		"access_count": updated.AccessCount,
		"max_access":   updated.MaxAccess,
		"burned":       burned,
	})
}

func (h *Handler) UpdateItemPolicy(w http.ResponseWriter, r *http.Request) {
	room, isOwner, ok := h.resolveActiveRoom(w, r, true)
	if !ok {
		return
	}

	itemID := r.PathValue("itemId")
	if !security.ValidateHexID(itemID) {
		writeError(w, http.StatusBadRequest, "invalid_item_id", "条目 ID 格式不正确")
		return
	}

	item, err := h.store.GetItemInRoom(r.Context(), room.ID, itemID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "item_not_found", "条目不存在")
		return
	}
	if err != nil {
		log.Printf("get item for policy update error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "更新失败")
		return
	}

	itemToken := strings.TrimSpace(r.Header.Get("X-Item-Token"))
	isUploader := security.VerifyTokenHash(itemToken, item.ItemTokenHash)
	if !isOwner && !isUploader {
		writeError(w, http.StatusForbidden, "forbidden", "仅创建者或上传者可修改该条目权限")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	var req UpdateItemPolicyRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "请求格式不正确")
		return
	}

	deletePolicy := item.DeletePolicy
	if req.DeletePolicy != "" {
		dp, valid := validateDeletePolicy(req.DeletePolicy)
		if !valid {
			writeError(w, http.StatusBadRequest, "invalid_delete_policy", "无效的删除权限设置")
			return
		}
		deletePolicy = dp
	}

	maxAccess := item.MaxAccess
	if req.MaxAccess != nil {
		if *req.MaxAccess < 0 || *req.MaxAccess > 100 {
			writeError(w, http.StatusBadRequest, "invalid_max_access", "访问次数限制须在 0~100 之间")
			return
		}
		maxAccess = *req.MaxAccess
	}

	pinned := item.Pinned
	if req.Pinned != nil {
		pinned = *req.Pinned
	}

	var pwdHashPtr *string
	if req.ClearPassword {
		empty := ""
		pwdHashPtr = &empty
	} else if req.Password != "" {
		if len(req.Password) > 72 {
			writeError(w, http.StatusBadRequest, "password_too_long", "密码长度不能超过 72 字节")
			return
		}
		hashed, hashErr := security.HashPassword(req.Password)
		if hashErr != nil {
			log.Printf("hash item password error: %v", hashErr)
			writeError(w, http.StatusInternalServerError, "internal_error", "服务器内部错误")
			return
		}
		pwdHashPtr = &hashed
	}

	updated, err := h.store.UpdateItemPolicy(r.Context(), room.ID, item.ID, deletePolicy, maxAccess, pinned, pwdHashPtr)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "item_not_found", "条目不存在")
		return
	}
	if err != nil {
		log.Printf("update item policy error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "更新失败")
		return
	}

	writeJSON(w, http.StatusOK, map[string]ItemDTO{"item": toItemDTO(updated, true)})
}

func (h *Handler) DeleteItem(w http.ResponseWriter, r *http.Request) {
	room, isOwner, ok := h.resolveActiveRoom(w, r, true)
	if !ok {
		return
	}

	itemID := r.PathValue("itemId")
	if !security.ValidateHexID(itemID) {
		writeError(w, http.StatusBadRequest, "invalid_item_id", "条目 ID 格式不正确")
		return
	}

	item, err := h.store.GetItemInRoom(r.Context(), room.ID, itemID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "item_not_found", "条目不存在")
		return
	}
	if err != nil {
		log.Printf("get item for delete error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "删除失败")
		return
	}

	itemToken := strings.TrimSpace(r.Header.Get("X-Item-Token"))
	isUploader := security.VerifyTokenHash(itemToken, item.ItemTokenHash)
	effectiveDeleteMode := room.DeleteMode
	if item.DeletePolicy == "owner_only" {
		effectiveDeleteMode = "owner_only"
	} else if item.DeletePolicy == "anyone" {
		effectiveDeleteMode = "anyone"
	}
	canDelete := isOwner || isUploader || effectiveDeleteMode == "anyone"
	if !canDelete {
		writeError(w, http.StatusForbidden, "forbidden", "无权删除此条目")
		return
	}

	deleted, err := h.store.DeleteItemInRoom(r.Context(), room.ID, itemID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "item_not_found", "条目不存在")
		return
	}
	if err != nil {
		log.Printf("delete item error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "删除失败")
		return
	}

	if deleted.Kind == "file" && deleted.FilePath != "" {
		if fullPath, safe := security.SafeJoinUnder(h.cfg.UploadDir, deleted.FilePath); safe {
			_ = os.Remove(fullPath)
		}
	}

	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}
