package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

var (
	ErrNotFound        = errors.New("not found")
	ErrCodeCollision   = errors.New("share code collision")
	ErrQuotaExceeded   = errors.New("room storage quota exceeded")
	ErrAccessExhausted = errors.New("item access limit reached")
)

type Room struct {
	ID             string
	Code           string
	OwnerTokenHash string
	PasswordHash   string
	WriteMode      string
	DeleteMode     string
	TotalBytes     int64
	HasContent     bool
	EmptyExpiresAt int64
	CreatedAt      int64
	ExpiresAt      int64
}

type Item struct {
	ID            string
	RoomID        string
	Kind          string
	Content       string
	FileName      string
	MimeType      string
	FilePath      string
	SizeBytes     int64
	ItemTokenHash string
	DeletePolicy  string
	PasswordHash  string
	MaxAccess     int
	AccessCount   int
	Pinned        bool
	CreatedAt     int64
}

type Store struct {
	db *sql.DB
}

func NewStore(sqlDB *sql.DB) *Store {
	return &Store{db: sqlDB}
}

func (s *Store) Close() error {
	return s.db.Close()
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func (s *Store) CreateRoom(ctx context.Context, room Room) error {
	const q = `
INSERT INTO rooms (id, code, owner_token_hash, password_hash, write_mode, delete_mode, total_bytes, has_content, empty_expires_at, created_at, expires_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`
	_, err := s.db.ExecContext(ctx, q,
		room.ID,
		room.Code,
		room.OwnerTokenHash,
		room.PasswordHash,
		room.WriteMode,
		room.DeleteMode,
		room.TotalBytes,
		boolToInt(room.HasContent),
		room.EmptyExpiresAt,
		room.CreatedAt,
		room.ExpiresAt,
	)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed: rooms.code") {
			return ErrCodeCollision
		}
		return fmt.Errorf("create room: %w", err)
	}
	return nil
}

func (s *Store) GetActiveRoomByCode(ctx context.Context, code string, nowMs int64) (*Room, error) {
	const q = `
SELECT id, code, owner_token_hash, password_hash, write_mode, delete_mode, total_bytes, has_content, empty_expires_at, created_at, expires_at
FROM rooms
WHERE code = ? AND expires_at > ? AND (has_content = 1 OR empty_expires_at > ?)
`
	var r Room
	var hasContent int
	err := s.db.QueryRowContext(ctx, q, code, nowMs, nowMs).Scan(
		&r.ID,
		&r.Code,
		&r.OwnerTokenHash,
		&r.PasswordHash,
		&r.WriteMode,
		&r.DeleteMode,
		&r.TotalBytes,
		&hasContent,
		&r.EmptyExpiresAt,
		&r.CreatedAt,
		&r.ExpiresAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("get active room: %w", err)
	}
	r.HasContent = hasContent == 1
	return &r, nil
}

func scanItem(scan func(dest ...any) error) (Item, error) {
	var it Item
	var pinned int
	err := scan(
		&it.ID,
		&it.RoomID,
		&it.Kind,
		&it.Content,
		&it.FileName,
		&it.MimeType,
		&it.FilePath,
		&it.SizeBytes,
		&it.ItemTokenHash,
		&it.DeletePolicy,
		&it.PasswordHash,
		&it.MaxAccess,
		&it.AccessCount,
		&pinned,
		&it.CreatedAt,
	)
	it.Pinned = pinned == 1
	if it.DeletePolicy == "" {
		it.DeletePolicy = "inherit"
	}
	return it, err
}

const itemSelectCols = `id, room_id, kind, content, file_name, mime_type, file_path, size_bytes, item_token_hash, delete_policy, item_password_hash, max_access, access_count, pinned, created_at`

func (s *Store) ListItemsByRoom(ctx context.Context, roomID string) ([]Item, error) {
	q := `SELECT ` + itemSelectCols + ` FROM items WHERE room_id = ? ORDER BY pinned DESC, created_at DESC, rowid DESC`
	rows, err := s.db.QueryContext(ctx, q, roomID)
	if err != nil {
		return nil, fmt.Errorf("list items: %w", err)
	}
	defer rows.Close()

	items := make([]Item, 0)
	for rows.Next() {
		it, err := scanItem(rows.Scan)
		if err != nil {
			return nil, fmt.Errorf("scan item: %w", err)
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate items: %w", err)
	}
	return items, nil
}

func (s *Store) AddItemAtomic(ctx context.Context, roomID string, nowMs int64, roomTTLMs int64, maxRoomBytes int64, item Item) (int64, int64, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, 0, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var totalBytes, expiresAt, emptyExpiresAt int64
	var hasContent int
	err = tx.QueryRowContext(ctx, `SELECT total_bytes, has_content, empty_expires_at, expires_at FROM rooms WHERE id = ?`, roomID).
		Scan(&totalBytes, &hasContent, &emptyExpiresAt, &expiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, 0, ErrNotFound
	}
	if err != nil {
		return 0, 0, fmt.Errorf("query room for quota: %w", err)
	}
	if expiresAt <= nowMs || (hasContent == 0 && emptyExpiresAt <= nowMs) {
		return 0, 0, ErrNotFound
	}
	if totalBytes+item.SizeBytes > maxRoomBytes {
		return 0, 0, ErrQuotaExceeded
	}

	deletePolicy := item.DeletePolicy
	if deletePolicy == "" {
		deletePolicy = "inherit"
	}

	const insQ = `
INSERT INTO items (id, room_id, kind, content, file_name, mime_type, file_path, size_bytes, item_token_hash, delete_policy, item_password_hash, max_access, access_count, pinned, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`
	if _, err := tx.ExecContext(ctx, insQ,
		item.ID,
		roomID,
		item.Kind,
		item.Content,
		item.FileName,
		item.MimeType,
		item.FilePath,
		item.SizeBytes,
		item.ItemTokenHash,
		deletePolicy,
		item.PasswordHash,
		item.MaxAccess,
		item.AccessCount,
		boolToInt(item.Pinned),
		item.CreatedAt,
	); err != nil {
		return 0, 0, fmt.Errorf("insert item: %w", err)
	}

	newTotal := totalBytes + item.SizeBytes
	effectiveExpiresAt := expiresAt
	if hasContent == 0 {
		effectiveExpiresAt = nowMs + roomTTLMs
		if _, err := tx.ExecContext(ctx, `UPDATE rooms SET total_bytes = ?, has_content = 1, expires_at = ? WHERE id = ?`, newTotal, effectiveExpiresAt, roomID); err != nil {
			return 0, 0, fmt.Errorf("promote room with first item: %w", err)
		}
	} else {
		if _, err := tx.ExecContext(ctx, `UPDATE rooms SET total_bytes = ? WHERE id = ?`, newTotal, roomID); err != nil {
			return 0, 0, fmt.Errorf("update room bytes: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return 0, 0, fmt.Errorf("commit add item: %w", err)
	}
	return newTotal, effectiveExpiresAt, nil
}

func (s *Store) GetItemInRoom(ctx context.Context, roomID, itemID string) (*Item, error) {
	q := `SELECT ` + itemSelectCols + ` FROM items WHERE id = ? AND room_id = ?`
	it, err := scanItem(s.db.QueryRowContext(ctx, q, itemID, roomID).Scan)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("get item in room: %w", err)
	}
	return &it, nil
}

func (s *Store) UpdateItemPolicy(ctx context.Context, roomID, itemID, deletePolicy string, maxAccess int, pinned bool, passwordHash *string) (*Item, error) {
	var res sql.Result
	var err error
	if passwordHash != nil {
		res, err = s.db.ExecContext(ctx,
			`UPDATE items SET delete_policy = ?, max_access = ?, pinned = ?, item_password_hash = ? WHERE id = ? AND room_id = ?`,
			deletePolicy, maxAccess, boolToInt(pinned), *passwordHash, itemID, roomID,
		)
	} else {
		res, err = s.db.ExecContext(ctx,
			`UPDATE items SET delete_policy = ?, max_access = ?, pinned = ? WHERE id = ? AND room_id = ?`,
			deletePolicy, maxAccess, boolToInt(pinned), itemID, roomID,
		)
	}
	if err != nil {
		return nil, fmt.Errorf("update item policy: %w", err)
	}
	if affected, err := res.RowsAffected(); err == nil && affected == 0 {
		return nil, ErrNotFound
	}
	return s.GetItemInRoom(ctx, roomID, itemID)
}

// ConsumeItemAccessAtomic atomically increments access_count for an item and burns it if max_access is reached.
func (s *Store) ConsumeItemAccessAtomic(ctx context.Context, roomID, itemID string) (*Item, bool, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, false, fmt.Errorf("begin consume tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	q := `SELECT ` + itemSelectCols + ` FROM items WHERE id = ? AND room_id = ?`
	it, err := scanItem(tx.QueryRowContext(ctx, q, itemID, roomID).Scan)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, ErrNotFound
	}
	if err != nil {
		return nil, false, fmt.Errorf("select item for access: %w", err)
	}

	if it.MaxAccess > 0 && it.AccessCount >= it.MaxAccess {
		return nil, false, ErrAccessExhausted
	}

	res, err := tx.ExecContext(ctx,
		`UPDATE items SET access_count = access_count + 1 WHERE id = ? AND room_id = ? AND (max_access = 0 OR access_count < max_access)`,
		itemID, roomID,
	)
	if err != nil {
		return nil, false, fmt.Errorf("increment access_count: %w", err)
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return nil, false, ErrAccessExhausted
	}

	it.AccessCount++
	burned := false
	if it.MaxAccess > 0 && it.AccessCount >= it.MaxAccess {
		burned = true
		if _, err := tx.ExecContext(ctx, `DELETE FROM items WHERE id = ? AND room_id = ?`, itemID, roomID); err != nil {
			return nil, false, fmt.Errorf("burn exhausted item: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `UPDATE rooms SET total_bytes = CASE WHEN total_bytes - ? < 0 THEN 0 ELSE total_bytes - ? END WHERE id = ?`, it.SizeBytes, it.SizeBytes, roomID); err != nil {
			return nil, false, fmt.Errorf("decrement room bytes on burn: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, false, fmt.Errorf("commit consume access: %w", err)
	}
	return &it, burned, nil
}

func (s *Store) DeleteItemInRoom(ctx context.Context, roomID, itemID string) (*Item, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	q := `SELECT ` + itemSelectCols + ` FROM items WHERE id = ? AND room_id = ?`
	it, err := scanItem(tx.QueryRowContext(ctx, q, itemID, roomID).Scan)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("select item to delete: %w", err)
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM items WHERE id = ? AND room_id = ?`, itemID, roomID); err != nil {
		return nil, fmt.Errorf("delete item: %w", err)
	}

	if _, err := tx.ExecContext(ctx, `UPDATE rooms SET total_bytes = CASE WHEN total_bytes - ? < 0 THEN 0 ELSE total_bytes - ? END WHERE id = ?`, it.SizeBytes, it.SizeBytes, roomID); err != nil {
		return nil, fmt.Errorf("decrement room bytes: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit delete item: %w", err)
	}
	return &it, nil
}

func (s *Store) DeleteRoom(ctx context.Context, roomID string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM rooms WHERE id = ?`, roomID)
	if err != nil {
		return fmt.Errorf("delete room: %w", err)
	}
	affected, err := res.RowsAffected()
	if err == nil && affected == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) ReleaseEmptyRoom(ctx context.Context, roomID string) (bool, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, fmt.Errorf("begin release tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var count int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM items WHERE room_id = ?`, roomID).Scan(&count); err != nil {
		return false, fmt.Errorf("count items for release: %w", err)
	}
	if count > 0 {
		return false, nil
	}

	res, err := tx.ExecContext(ctx, `DELETE FROM rooms WHERE id = ?`, roomID)
	if err != nil {
		return false, fmt.Errorf("delete empty room: %w", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("rows affected release: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return false, fmt.Errorf("commit release: %w", err)
	}
	return affected > 0, nil
}

func (s *Store) UpdateRoomSettings(ctx context.Context, roomID, writeMode, deleteMode string, passwordHash *string) error {
	var err error
	if passwordHash != nil {
		_, err = s.db.ExecContext(ctx, `UPDATE rooms SET write_mode = ?, delete_mode = ?, password_hash = ? WHERE id = ?`,
			writeMode, deleteMode, *passwordHash, roomID)
	} else {
		_, err = s.db.ExecContext(ctx, `UPDATE rooms SET write_mode = ?, delete_mode = ? WHERE id = ?`,
			writeMode, deleteMode, roomID)
	}
	if err != nil {
		return fmt.Errorf("update room settings: %w", err)
	}
	return nil
}

func (s *Store) CleanupExpiredRooms(ctx context.Context, nowMs int64) ([]string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin cleanup tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	rows, err := tx.QueryContext(ctx, `SELECT id FROM rooms WHERE expires_at <= ? OR (has_content = 0 AND empty_expires_at <= ?)`, nowMs, nowMs)
	if err != nil {
		return nil, fmt.Errorf("select expired rooms: %w", err)
	}
	ids := make([]string, 0)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			_ = rows.Close()
			return nil, fmt.Errorf("scan expired room id: %w", err)
		}
		ids = append(ids, id)
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate expired rooms: %w", err)
	}

	if len(ids) > 0 {
		if _, err := tx.ExecContext(ctx, `DELETE FROM rooms WHERE expires_at <= ? OR (has_content = 0 AND empty_expires_at <= ?)`, nowMs, nowMs); err != nil {
			return nil, fmt.Errorf("delete expired rooms: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit cleanup: %w", err)
	}
	return ids, nil
}
