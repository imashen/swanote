package db

import (
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

const schemaSQL = `
CREATE TABLE IF NOT EXISTS rooms (
	id TEXT PRIMARY KEY,
	code TEXT NOT NULL UNIQUE,
	owner_token_hash TEXT NOT NULL,
	password_hash TEXT NOT NULL DEFAULT '',
	write_mode TEXT NOT NULL DEFAULT 'collaborative' CHECK (write_mode IN ('collaborative', 'owner_only')),
	delete_mode TEXT NOT NULL DEFAULT 'owner_only' CHECK (delete_mode IN ('owner_only', 'anyone')),
	total_bytes INTEGER NOT NULL DEFAULT 0,
	has_content INTEGER NOT NULL DEFAULT 0,
	empty_expires_at INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rooms_expires_at ON rooms(expires_at);

CREATE TABLE IF NOT EXISTS items (
	id TEXT PRIMARY KEY,
	room_id TEXT NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('text', 'file')),
	content TEXT NOT NULL DEFAULT '',
	file_name TEXT NOT NULL DEFAULT '',
	mime_type TEXT NOT NULL DEFAULT '',
	file_path TEXT NOT NULL DEFAULT '',
	size_bytes INTEGER NOT NULL DEFAULT 0,
	item_token_hash TEXT NOT NULL,
	delete_policy TEXT NOT NULL DEFAULT 'inherit' CHECK (delete_policy IN ('inherit', 'owner_only', 'anyone')),
	item_password_hash TEXT NOT NULL DEFAULT '',
	max_access INTEGER NOT NULL DEFAULT 0,
	access_count INTEGER NOT NULL DEFAULT 0,
	pinned INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_items_room_created ON items(room_id, created_at DESC);
`

func Open(dbPath string) (*sql.DB, error) {
	if err := os.MkdirAll(filepath.Dir(dbPath), 0700); err != nil {
		return nil, fmt.Errorf("create db dir: %w", err)
	}

	dsn := "file:" + url.PathEscape(dbPath)
	// Preserve slashes for absolute/relative paths while passing pragmas safely.
	absPath, err := filepath.Abs(dbPath)
	if err == nil {
		dsn = "file:" + absPath + "?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"
	} else {
		dsn = dsn + "?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"
	}

	sqlDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}

	// Single connection avoids SQLite write-lock contention.
	sqlDB.SetMaxOpenConns(1)
	sqlDB.SetMaxIdleConns(1)

	if err := sqlDB.Ping(); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}

	if _, err := sqlDB.Exec(schemaSQL); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("init schema: %w", err)
	}

	if err := migrateRoomsTable(sqlDB); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("migrate rooms schema: %w", err)
	}

	if err := migrateItemsTable(sqlDB); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("migrate items schema: %w", err)
	}

	return sqlDB, nil
}

func migrateItemsTable(sqlDB *sql.DB) error {
	rows, err := sqlDB.Query(`PRAGMA table_info(items)`)
	if err != nil {
		return fmt.Errorf("pragma table_info(items): %w", err)
	}
	cols := make(map[string]bool)
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull int
		var dflt sql.NullString
		var pk int
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
			_ = rows.Close()
			return fmt.Errorf("scan table_info(items): %w", err)
		}
		cols[name] = true
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return fmt.Errorf("iterate table_info(items): %w", err)
	}

	alters := []struct {
		col string
		sql string
	}{
		{"delete_policy", `ALTER TABLE items ADD COLUMN delete_policy TEXT NOT NULL DEFAULT 'inherit'`},
		{"item_password_hash", `ALTER TABLE items ADD COLUMN item_password_hash TEXT NOT NULL DEFAULT ''`},
		{"max_access", `ALTER TABLE items ADD COLUMN max_access INTEGER NOT NULL DEFAULT 0`},
		{"access_count", `ALTER TABLE items ADD COLUMN access_count INTEGER NOT NULL DEFAULT 0`},
		{"pinned", `ALTER TABLE items ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0`},
	}
	for _, a := range alters {
		if !cols[a.col] {
			if _, err := sqlDB.Exec(a.sql); err != nil {
				return fmt.Errorf("add items.%s: %w", a.col, err)
			}
		}
	}
	return nil
}

func migrateRoomsTable(sqlDB *sql.DB) error {
	rows, err := sqlDB.Query(`PRAGMA table_info(rooms)`)
	if err != nil {
		return fmt.Errorf("pragma table_info: %w", err)
	}
	cols := make(map[string]bool)
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull int
		var dflt sql.NullString
		var pk int
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
			_ = rows.Close()
			return fmt.Errorf("scan table_info: %w", err)
		}
		cols[name] = true
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return fmt.Errorf("iterate table_info: %w", err)
	}

	if !cols["has_content"] {
		if _, err := sqlDB.Exec(`ALTER TABLE rooms ADD COLUMN has_content INTEGER NOT NULL DEFAULT 0`); err != nil {
			return fmt.Errorf("add has_content column: %w", err)
		}
	}
	if !cols["empty_expires_at"] {
		if _, err := sqlDB.Exec(`ALTER TABLE rooms ADD COLUMN empty_expires_at INTEGER NOT NULL DEFAULT 0`); err != nil {
			return fmt.Errorf("add empty_expires_at column: %w", err)
		}
	}

	if _, err := sqlDB.Exec(`UPDATE rooms SET has_content = 1 WHERE EXISTS (SELECT 1 FROM items WHERE items.room_id = rooms.id)`); err != nil {
		return fmt.Errorf("backfill has_content: %w", err)
	}
	if _, err := sqlDB.Exec(`UPDATE rooms SET empty_expires_at = expires_at WHERE empty_expires_at = 0`); err != nil {
		return fmt.Errorf("backfill empty_expires_at: %w", err)
	}
	if _, err := sqlDB.Exec(`CREATE INDEX IF NOT EXISTS idx_rooms_empty_expires ON rooms(has_content, empty_expires_at)`); err != nil {
		return fmt.Errorf("create empty_expires index: %w", err)
	}
	return nil
}
