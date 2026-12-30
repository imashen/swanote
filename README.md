# Swanote — Temporary Web Clipboard & LAN P2P File Drop

**English** | [简体中文](README.zh-CN.md)

> Live Demo: [https://swanote.com](https://swanote.com) · GitHub: [github.com/imashen/swanote](https://github.com/imashen/swanote) (SHA-256 object format)

A lightweight, self-hosted temporary web clipboard and full-speed LAN P2P file drop built with **Go + SQLite** and **React 19 + TypeScript + Vite 6**.

Styled with the **Swanote · Folio Tide** brand palette (Paper `#F7F6EE` light / Night Tide `#0F2737` dark) and the **TypeUI Artistic** editorial print aesthetic.

- **Backend**: Go `>= 1.24`, pure-Go SQLite (`modernc.org/sqlite`, zero CGO/GCC required), `gorilla/websocket`, `golang.org/x/crypto`
- **Frontend**: React 19, TypeScript 5.7, Vite 6, `lucide-react`, `qrcode`

## Screenshots

### Share Code Workspace (Light · Paper)
![Swanote Share Code workspace in Paper light mode](docs/screenshots/share-light.png)

### Share Code Workspace (Dark · Night Tide · English)
![Swanote Share Code workspace in Night Tide dark mode and English](docs/screenshots/share-dark-en.png)

### LAN Direct Drop (WebRTC P2P Radar)
![Swanote LAN Direct Drop showing live peer discovery radar](docs/screenshots/lan-drop.png)

---

## Key Features

### 1. Share Code Mode (Temporary Web Clipboard)
- Automatically generates an unambiguous **8-character share code** on load (excluding `0/O/1/I`) with an inline **QR code** and `/c/:code` link.
- **Auto-release when empty**: unused share codes release automatically when leaving, rotating, or after **3 minutes** of inactivity.
- **15-minute auto-expiration**: countdown begins once content is stored; expired rooms return `404` immediately and a background job (`30s` interval) purges SQLite records and files from disk.
- **Instant manual burn**: two-step confirmation inside the QR card header destroys the entire room; individual items can also be deleted.
- **Limits & content types**: text ≤ `512 KB`, single file ≤ `10 MB`, room total ≤ `50 MB` (hover circular progress ring beside the file picker). Supports plain text, safe clickable `http(s)` links, clipboard image paste, drag-and-drop, and `3s` multi-device polling (paused when tab is hidden).

### 2. Room-Level & Per-Item Fine-Grained Permissions
Integrated inside `SHARE CODE WORKSPACE`:
- **Room settings (owner only)**:
  - `write_mode`: `collaborative` (anyone can add) / `owner_only`
  - `delete_mode`: `owner_only` / `anyone`
  - Optional bcrypt room access password
- **Per-item controls**:
  - Delete policy override: `inherit` / `owner_only` / `anyone`
  - Atomic access/download limit (including **burn-after-read**)
  - Independent bcrypt item password
  - Pin to top

### 3. LAN Direct Drop Mode (Mutually Exclusive with Share Code)
- Switching between **Share Code** and **LAN Drop** cleanly separates both workflows (no share code / QR clutter and no 50 MB size cap in LAN mode).
- Automatic same-network device discovery over WebSocket (`/api/ws`) with a smooth Bézier green radar beacon and `(You)` self card in `LAN RADAR`.
- **Serialized multi-file WebRTC P2P transfer** (queued per peer so concurrent files never interleave on the DataChannel).
- Optional browser Clipboard API auto-sync across nearby devices (requires `localhost` or `https://` secure context).

### 4. Brand Motion, Bilingual UI & Polish
- **Bilingual (`zh` / `en`)**: zero-dependency strongly typed dictionary (`frontend/src/i18n/messages.ts`) with one-click toggle persisted in `localStorage` (`swanote_clip_lang`). Switching language never drops the WebSocket connection.
- **Light / Dark Themes (Paper / Night Tide)**: persisted in `localStorage` (`swanote_clip_theme`), featuring a soft low-glare mist QR code (`#9EBBC0` / `#0B1E2B`) in dark mode.
- **UX polish**: centered brand masthead with GitHub link, high-DPI QR zoom & PNG download, safe raster image preview lightbox (excludes SVG), long-text auto-fold, file-type icons, global `Ctrl+V` paste & `Esc` shortcuts, smooth toast exits, and wrong-password shake feedback.
- Unified `cubic-bezier(0.22, 1, 0.36, 1)` motion curve, `scrollbar-gutter: stable`, and slim theme-matched scrollbars.
- **Animated splash intro**: zero-flash `#pre-splash` bootstrap plays the official play-once animated Swanote logo GIFs (`logo-intro-{light,dark}.gif`), then docks a transparent vector SVG into the centered masthead via Web Animations API (honors `prefers-reduced-motion: reduce`).

---

## Deployment Guide

### Release Channels (GHCR Multi-Arch Images)

Pre-built images for **`linux/amd64`** and **`linux/arm64`** are published automatically to GitHub Container Registry via [`.github/workflows/docker-publish.yml`](.github/workflows/docker-publish.yml):

| Channel | Image | Trigger | Version Tags |
| --- | --- | --- | --- |
| **Stable** | `ghcr.io/imashen/swanote:latest` | Published GitHub Release or `v*` tag push | `:latest`, `:stable`, `:v1.0.0`, `:1.0` |
| **Nightly** | `ghcr.io/imashen/swanote:nightly` | Every push to `main` | `:nightly`, `:nightly-<short-sha>` |

- **Stable** (recommended for production): latest tagged release **`v1.0.0`** (`ghcr.io/imashen/swanote:latest` / `ghcr.io/imashen/swanote:v1.0.0`).
- **Nightly** (tracks `main` continuously): `ghcr.io/imashen/swanote:nightly`.

> First-time GHCR note: GitHub sets newly created packages to **Private** by default. Toggle `Packages → swanote → Package settings → Visibility` to **Public** once so anyone can pull without logging in.

### Option 1 — Docker Compose + Caddy Automatic HTTPS (Recommended)

Best for deploying on a VPS with a custom domain (e.g. `swanote.com`). Caddy automatically obtains and renews Let's Encrypt TLS certificates while Swanote serves both the API/WebSocket and built React SPA from one ~33 MB Alpine container.

**`Caddyfile`**
```caddyfile
swanote.com {
  encode zstd gzip
  reverse_proxy swanote:8080 {
    header_up X-Forwarded-For {remote_host}
  }
}
```

**`docker-compose.yml`**
```yaml
services:
  swanote:
    # Stable release (recommended)
    image: ghcr.io/imashen/swanote:latest
    # To follow Nightly builds from main instead, use:
    # image: ghcr.io/imashen/swanote:nightly
    container_name: swanote
    restart: unless-stopped
    environment:
      CLIPBOARD_ADDR: "0.0.0.0:8080"
      CLIPBOARD_DATA_DIR: "/data"
      CLIPBOARD_STATIC_DIR: "/app/static"
      CLIPBOARD_TRUST_PROXY: "1"
      SITE_URL: "https://swanote.com"
    volumes:
      - swanote_data:/data
    expose:
      - "8080"

  caddy:
    image: caddy:2-alpine
    container_name: swanote-caddy
    restart: unless-stopped
    depends_on:
      swanote:
        condition: service_healthy
    ports:
      - "80:80"
      - "443:443"
      - "443:443/udp"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config

volumes:
  swanote_data:
  caddy_data:
  caddy_config:
```

Start and update:
```bash
# Start services
docker compose up -d

# Update to the latest image later
docker compose pull && docker compose up -d
```

---

### Option 2 — Docker CLI Quick Start

**Stable (Bridge Mode with custom domain)**
```bash
docker run -d \
  --name swanote \
  --restart unless-stopped \
  -p 8080:8080 \
  -e SITE_URL=https://swanote.com \
  -v swanote_data:/data \
  ghcr.io/imashen/swanote:latest
```

**Nightly (Latest `main` build)**
```bash
docker run -d \
  --name swanote-nightly \
  --restart unless-stopped \
  -p 8080:8080 \
  -v swanote_data:/data \
  ghcr.io/imashen/swanote:nightly
```

**Linux Home / Office LAN Discovery (`--network host`)**
```bash
docker run -d \
  --name swanote \
  --restart unless-stopped \
  --network host \
  -e CLIPBOARD_ADDR=0.0.0.0:8080 \
  -v swanote_data:/data \
  ghcr.io/imashen/swanote:latest
```

> With `--network host`, `/api/network` detects the host machine's private LAN IPv4 address directly so QR codes automatically point phones on the same Wi-Fi to the right LAN URL.

---

### Option 3 — Build Docker Image Locally from Source

The multi-stage [Dockerfile](Dockerfile) compiles the React frontend (`node:26-alpine`) and the static pure-Go binary (`golang:1.27-alpine`, `CGO_ENABLED=0`) into an `alpine:3.21` runtime image running as non-root user `swanote` with a built-in `HEALTHCHECK`.

```bash
git clone https://github.com/imashen/swanote.git
cd swanote
docker build -t swanote:local .
docker run -d --name swanote -p 8080:8080 -v swanote_data:/data swanote:local
```

---

### Option 4 — Standalone Binary + Built SPA (No Docker)

```bash
# 1. Build frontend SPA
cd frontend && npm ci && npm run build && cd ..

# 2. Build pure-Go backend binary (no CGO required)
cd backend && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ./bin/swanote-server ./cmd/server && cd ..

# 3. Run single binary serving API, WebSocket & SPA
CLIPBOARD_ADDR=0.0.0.0:8080 \
CLIPBOARD_DATA_DIR=./backend/data \
CLIPBOARD_STATIC_DIR=./frontend/dist \
SITE_URL=https://swanote.com \
./backend/bin/swanote-server
```

---

## Security

- **SQL injection defense**: every SQLite query uses `?` parameterized placeholders; share codes strictly match `^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$`.
- **Authorization & anti-IDOR**: rooms issue `owner_token` and items issue `item_token`, stored only as SHA-256 hashes and compared in constant time. Every item operation filters by `WHERE id = ? AND room_id = ?`.
- **Path traversal & XSS defense**: uploads are stored under random hex IDs checked with `SafeJoinUnder`; original filenames are sanitized. Downloads enforce `Content-Type: application/octet-stream`, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`. React renders text safely with `rel="noopener noreferrer"` on `http(s)` links.
- **Rate limiting, CSWSH & DoS defense**: per-IP token buckets with temporary `429` bans after repeated `404` probes, `http.MaxBytesReader` body caps, and shared `security.IsAllowedOrigin` validation for CORS & WebSocket handshakes.
- **Path-aware CSP**: `/api/` enforces strict `default-src 'none'; frame-ancestors 'none'` + `no-store`; SPA routes use a tight self-hosted policy.

---

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `CLIPBOARD_ADDR` | `127.0.0.1:8080` | HTTP / WebSocket bind address (`0.0.0.0:8080` in Docker) |
| `CLIPBOARD_DATA_DIR` | `./data` | Data directory for `clipboard.db` and `uploads/` (`/data` in Docker) |
| `CLIPBOARD_STATIC_DIR` | *(empty)* | Built frontend directory (e.g. `/app/static`); omit for API-only mode |
| `SITE_URL` | *(empty)* | Public URL (e.g. `https://swanote.com`, also accepts `CLIPBOARD_SITE_URL`) used for QR codes, share links, window bar display, and CORS/WebSocket allowlist |
| `CLIPBOARD_CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Additional comma-separated allowed origins (same-origin, `localhost`, and private/CGNAT LAN origins are automatically allowed) |
| `CLIPBOARD_TRUST_PROXY` | `0` | Set to `1` behind a trusted reverse proxy to read client IP from `X-Forwarded-For` |

---

## API Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `GET` | `/api/network` | Local LAN IPs and configured `site_url` |
| `GET` | `/api/ws` | LAN discovery & WebRTC signaling WebSocket |
| `POST` | `/api/rooms` | Create a temporary share-code room |
| `GET` | `/api/rooms/{code}` | Fetch room metadata and items |
| `PATCH` | `/api/rooms/{code}` | Update room permissions or password |
| `DELETE` | `/api/rooms/{code}` | Immediately burn a room |
| `POST` | `/api/rooms/{code}/release` | Release an empty room |
| `POST` | `/api/rooms/{code}/items` | Add text or upload a file |
| `PATCH` | `/api/rooms/{code}/items/{itemId}` | Update per-item fine-grained permissions |
| `POST` | `/api/rooms/{code}/items/{itemId}/access` | Unlock/access protected or counted text item |
| `GET` | `/api/rooms/{code}/items/{itemId}/download` | Download file attachment securely |
| `DELETE` | `/api/rooms/{code}/items/{itemId}` | Delete a single item |

---

## Project Structure

```text
.
├── .github/workflows/
│   └── docker-publish.yml        # Automated GHCR multi-arch builds (nightly & stable)
├── docs/screenshots/
│   ├── share-light.png
│   ├── share-dark-en.png
│   └── lan-drop.png
├── Dockerfile                    # Multi-stage build (Node 26 Alpine + Go 1.27 Alpine -> Alpine 3.21)
├── .dockerignore
├── .gitignore
├── LICENSE
├── README.md                     # English (default)
├── README.zh-CN.md               # 简体中文
├── backend/
│   ├── cmd/server/
│   ├── internal/
│   │   ├── api/                  # HTTP/SPA router, handlers, integration tests
│   │   ├── config/               # Environment configuration
│   │   ├── db/                   # SQLite schema migrations & store
│   │   ├── lan/                  # WebSocket discovery & WebRTC signaling hub
│   │   └── security/             # Hashing, sanitization, rate limiter, origin checks
│   ├── go.mod
│   └── go.sum
└── frontend/
    ├── index.html
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts            # Dev server 0.0.0.0:5173 + /api (WS) proxy to 127.0.0.1:8080
    ├── public/
    │   ├── favicon.svg / favicon.ico / apple-touch-icon.png / og-card-dark.jpg
    │   └── brand/
    │       ├── logo-horizontal-{light,dark}.svg
    │       ├── logo-intro-{light,dark}.gif
    │       ├── emblem-only-{light,dark}.svg
    │       ├── amber-star.svg
    │       └── water-ribbon.svg
    └── src/
        ├── App.tsx
        ├── main.tsx
        ├── api/client.ts
        ├── components/
        │   ├── ClipboardWorkspace.tsx
        │   ├── ShareItemCard.tsx
        │   └── SplashIntro.tsx
        ├── i18n/messages.ts
        ├── lan/useLanPeers.ts
        ├── styles/app.css
        └── types/clipboard.ts
```

---

## Local Development & Migration

### Requirements
- **Go** `>= 1.24` (tested with `go1.27.5`, no CGO/GCC needed)
- **Node.js** `>= 20` & **npm** (tested with `v26.14.0` / `11.21.3`)

### Start Dev Servers

Terminal 1 — Backend (`127.0.0.1:8080`):
```bash
cd backend && go run ./cmd/server
```

Terminal 2 — Frontend (`0.0.0.0:5173`, proxies `/api` & `/api/ws` to `127.0.0.1:8080`):
```bash
cd frontend && npm ci && npm run dev
```

Open `http://localhost:5173/`.

### Migrating to Another Machine
```bash
tar -czf swanote-dev.tar.gz \
  --exclude='swanote/frontend/node_modules' \
  --exclude='swanote/frontend/dist' \
  --exclude='swanote/backend/bin' \
  --exclude='swanote/backend/data' \
  swanote
```

---

## Git Object Format (SHA-256)

This repository uses the **SHA-256** Git object format (recommended Git `>= 2.40`):

```bash
git init --object-format=sha256 -b main
git remote add origin https://github.com/imashen/swanote.git
```

---

## Tests & Build

```bash
# Backend tests with race detector
cd backend && go test -race -v ./...

# Frontend type-check and production build
cd frontend && npm run build

# Health check
curl http://127.0.0.1:8080/api/health
```

---

## Inspiration & Credits

- **[SnapDrop](https://github.com/SnapDrop/snapdrop)** — inspiration for automatic local device discovery and full-speed WebRTC P2P file transfers.
- **[copied.online](https://copied.online/)** — inspiration for ephemeral share-code web clipboards.

## License

[MIT](LICENSE)
