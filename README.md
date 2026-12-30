# Swanote — 临时网页剪切板 & 局域网直传

> GitHub 仓库：[github.com/imashen/swanote](https://github.com/imashen/swanote)（仓库对象格式：`SHA-256`）

基于 **Go + SQLite** 后端与 **React 19 + TypeScript + Vite 6** 前端的跨设备临时剪切板与局域网 P2P 直传工具，域名标识为 `swanote.com`。

视觉采用 **Swanote · Folio Tide** 品牌主题（浅色 Paper `#F7F6EE` / 深色 Night Tide `#0F2737`）结合 **TypeUI Artistic** 编辑印刷风格。

- **后端依赖**：Go `>= 1.24`、纯 Go SQLite（`modernc.org/sqlite`，无需 CGO/GCC）、`gorilla/websocket`、`golang.org/x/crypto`
- **前端依赖**：React 19、TypeScript 5.7、Vite 6、`lucide-react`、`qrcode`

## 灵感来源（Inspiration & Credits）

- **[SnapDrop](https://github.com/SnapDrop/snapdrop)** — 局域网设备自动发现与 WebRTC P2P 文件满速直传的交互灵感来源。
- **[copied.online](https://copied.online/)** — 基于临时分享码的跨设备网页剪切板灵感来源。

---

## 核心功能（当前实现）

### 1. 分享码模式（临时网页剪切板）
- 打开首页自动生成 **8 位无歧义临时分享码**（排除 `0/O/1/I`），默认展示 **二维码** 与 `/c/:code` 分享链接。
- **空置自动释放**：若未存入内容直接离开、换码或空置满 **3 分钟**，房间会自动释放。
- **15 分钟自动销毁**：存入内容后开始倒计时，到期后接口立即返回 `404`，后台定时任务（每 `30s`）清理 SQLite 记录与磁盘文件。
- **随时手动销毁**：二维码卡片头部支持二次确认一键销毁整个房间，也可删除单条内容。
- **容量与内容支持**：单条文本 ≤ `512 KB`、单个文件 ≤ `10 MB`、单板总容量 ≤ `50 MB`（文件按钮旁提供悬停显示详情的圆形环状进度条）。
- 支持纯文本、安全外链（仅 `http://` / `https://`）、剪贴板图片粘贴、拖拽与选择器上传；每 `3s` 自动同步多端内容（页面隐藏时暂停轮询）。

### 2. 房间级 & 单条/单文件精细化权限管理
权限与密码面板已整合在 `SHARE CODE WORKSPACE` 内，支持两级控制：
- **房间全局策略**：
  - `write_mode`：`collaborative`（所有人可添加）/ `owner_only`（仅创建者可添加）
  - `delete_mode`：`owner_only`（仅创建者可删）/ `anyone`（所有人可删）
  - 可选 bcrypt 房间访问密码
- **单条/单文件精细化规则**：
  - 删除策略覆盖：`inherit`（跟随房间）/ `owner_only` / `anyone`
  - 访问/下载次数上限：原子计数扣减，支持 **阅后即焚**
  - 独立单条 bcrypt 密码
  - 置顶开关

### 3. 局域网直传模式（SnapDrop 风格，与分享码互斥）
- 顶部双模式胶囊切换：**分享码** 与 **局域网直传** 互斥（切换后隐藏分享码与二维码区域，无 50 MB 上限）。
- 基于 WebSocket（`/api/ws`）的同网段自动设备发现；在线设备状态配有慢速贝塞尔曲线（`3.6s cubic-bezier(0.22, 1, 0.36, 1)`）绿色扩散电波，`LAN RADAR` 内标注 `（本机）`。
- 支持 **多文件串行 WebRTC P2P 满速直传**（按目标设备排队发送，避免数据通道交错丢文件）。
- 支持借助浏览器 Clipboard API 进行局域网剪切板自动同步。

### 4. 品牌动效、双语与交互细节
- **中英双语切换（`zh` / `en`）**：内置强类型零依赖词典（`frontend/src/i18n/messages.ts`），右上角一键切换并持久化至 `localStorage`（`swanote_clip_lang`）；切换语言不中断 WebSocket 局域网连接。
- **浅色 / 深色双主题（Paper / Night Tide）**：状态持久化至 `localStorage`（`swanote_clip_theme`）；深色模式二维码采用柔和雾蓝底 `#9EBBC0` 与深墨码点 `#0B1E2B`，低眩光且扫码清晰。
- **细节打磨**：居中品牌顶栏、高清二维码放大与 PNG 下载、安全位图预览灯箱（排除 SVG）、长文本折叠展开、文件类型智能图标、全局 `Ctrl+V` 粘贴与 `Esc` 快捷键、Toast 图标与平滑退场、密码错误轻抖反馈。
- 全局统一 `cubic-bezier(0.22, 1, 0.36, 1)` 缓动曲线，启用 `scrollbar-gutter: stable` 与主题配色窄边滚动条。
- **开屏动画与丝滑收拢**：每次首次加载与刷新页面时，通过 `#pre-splash` 遮罩消除闪烁，播放单次播放的官方横版动画 GIF（`logo-intro-light.gif` / `logo-intro-dark.gif`），就绪后通过 Web Animations API 切换透明矢量 SVG 丝滑收拢至顶部居中 Logo（支持 `prefers-reduced-motion: reduce`）。

---

## 安全防护

- **防 SQL 注入**：所有 SQLite 查询使用 `?` 参数化占位符，分享码严格匹配 `^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$`。
- **防越权与防 IDOR**：
  - 创建房间返回 `owner_token`，写入条目返回 `item_token`；数据库仅存 SHA-256 哈希并使用恒定时间比较。
  - 所有条目读取、下载、更新、删除均强制限定 `WHERE id = ? AND room_id = ?`。
- **防目录穿越与 XSS**：
  - 上传文件使用随机 hex ID 存盘，经 `SafeJoinUnder` 校验路径，原文件名严格清洗。
  - 文件下载强制 `Content-Type: application/octet-stream`、`Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Cache-Control: no-store`。
  - 前端仅以 React 文本节点渲染内容，外链强制 `rel="noopener noreferrer"`。
- **防暴力枚举、CSWSH 与 DoS**：
  - 基于 IP 的令牌桶限流，连续 404 查询达到阈值后临时封禁并返回 `429`。
  - 请求体大小受 `http.MaxBytesReader` 严格限制。
  - HTTP CORS 与 WebSocket 握手共用 `security.IsAllowedOrigin` 校验，仅允许白名单、同源、`localhost` 及私有/CGNAT 内网来源，拦截任意外部站点。

---

## 目录结构

```text
.
├── Dockerfile                    # 多阶段构建（Node 26 Alpine + Go 1.27 Alpine → Alpine 3.21 单容器）
├── .dockerignore
├── .gitignore
├── README.md
├── backend/
│   ├── cmd/server/                 # 服务入口
│   ├── internal/
│   │   ├── api/                    # HTTP 路由、处理器与集成测试 (handlers.go, router.go, handlers_test.go)
│   │   ├── config/                 # 环境变量与默认值 (config.go)
│   │   ├── db/                     # SQLite 建表迁移与存储操作 (db.go, store.go)
│   │   ├── lan/                    # WebSocket 局域网发现与 WebRTC 信令 (hub.go, hub_test.go)
│   │   └── security/               # 加密哈希、清洗、限流、来源校验
│   ├── go.mod
│   └── go.sum
└── frontend/
    ├── index.html                  # 主题引导脚本与零闪烁 #pre-splash 遮罩
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts              # 0.0.0.0:5173 + /api (含 WebSocket) 代理至 127.0.0.1:8080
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

## 环境要求

在新机器上继续开发仅需：
- **Go** `>= 1.24`（因使用纯 Go `modernc.org/sqlite`，**无需**安装 CGO / GCC）
- **Node.js** `>= 20` 与 **npm**（当前开发环境为 Node `v26.14.0` / npm `11.21.3`）
- **无需** Python 或额外图像处理工具（`logo-intro-{light,dark}.gif` 已直接随仓库存放在 `frontend/public/brand/`）

---

## 迁移到其他机器继续开发

### 1. 打包或同步时应排除的目录
避免携带跨平台编译产物、庞大的依赖缓存或本地临时数据：
- `frontend/node_modules/`
- `frontend/dist/`
- `backend/bin/`
- `backend/data/`（SQLite 数据库与临时上传目录会在后端启动时自动初始化）

#### 方式 A：`tar` 打包迁移
在当前项目根目录上一级执行（例如目录名为 `software-dev`）：

```bash
tar -czf swanote-dev.tar.gz \
  --exclude='software-dev/frontend/node_modules' \
  --exclude='software-dev/frontend/dist' \
  --exclude='software-dev/backend/bin' \
  --exclude='software-dev/backend/data' \
  software-dev
```

在目标机器解压：

```bash
tar -xzf swanote-dev.tar.gz
cd software-dev
```

#### 方式 B：`rsync` 直传
```bash
rsync -avz --progress \
  --exclude='frontend/node_modules/' \
  --exclude='frontend/dist/' \
  --exclude='backend/bin/' \
  --exclude='backend/data/' \
  ./ user@target-host:/path/to/software-dev/
```

### 2. 在新机器启动开发环境

打开两个终端分别启动后端与前端：

**终端 1 — 后端（默认监听 `127.0.0.1:8080`）**

```bash
cd backend
go run ./cmd/server
```

或先编译再运行：

```bash
cd backend
go build -o ./bin/clipboard-server ./cmd/server
./bin/clipboard-server
```

**终端 2 — 前端（默认监听 `0.0.0.0:5173`，自动代理 `/api` 与 WebSocket 到 `127.0.0.1:8080`）**

```bash
cd frontend
npm ci        # 若 lockfile 有冲突或需重新解析，可改用 npm install
npm run dev
```

启动后访问 `http://localhost:5173/`。

### 3. 局域网多设备联调说明
- 宿主机防火墙只需放行 TCP **`5173`** 端口（无需直接暴露 `8080`，因为 Vite dev server 已在 [vite.config.ts](frontend/vite.config.ts) 中配置 `/api` 与 `ws: true` 反向代理）。
- 手机或同网段电脑访问 `http://<本机局域网IP>:5173`；当本机通过 `localhost` 打开时，生成的二维码会自动优先使用探测到的局域网 IP。
- **浏览器安全上下文提示**：在非 `localhost` 的普通 `http://` 局域网地址下，浏览器可能会限制自动读取 `navigator.clipboard`，但手动粘贴、分享码同步及 WebRTC P2P 文件直传均可正常使用。

---

## Docker 部署（Alpine 单镜像）

仓库根目录提供了多阶段 [Dockerfile](Dockerfile)：自动编译前端静态资源（`node:26-alpine`，与开发环境一致）与纯 Go 静态二进制文件（`golang:1.27-alpine`，与开发环境一致，`CGO_ENABLED=0`），最终运行于轻量的 `alpine:3.21` 镜像（非 root 用户 `swanote`，自带 `HEALTHCHECK`）。

### 1. 构建镜像

```bash
docker build -t swanote:latest .
```

### 2. 启动容器

**标准桥接模式（单机 / 反向代理部署，支持 `SITE_URL` 自定义域名）：**

```bash
docker run -d \
  --name swanote \
  --restart unless-stopped \
  -p 8080:8080 \
  -e SITE_URL=https://clip.swanote.com \
  -v swanote_data:/data \
  swanote:latest
```

**Linux 局域网 P2P 自动发现推荐（`--network host`）：**

```bash
docker run -d \
  --name swanote \
  --restart unless-stopped \
  --network host \
  -e CLIPBOARD_ADDR=0.0.0.0:8080 \
  -v swanote_data:/data \
  swanote:latest
```

> 使用 `--network host` 可让 `/api/network` 直接探测宿主机局域网 IP，使同 Wi-Fi 手机扫码自动跳转到正确的局域网地址。

访问 `http://<服务器IP>:8080/` 即可使用。

---

## 后端环境变量配置

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `CLIPBOARD_ADDR` | `127.0.0.1:8080` | HTTP / WebSocket 监听地址（Docker 镜像内默认为 `0.0.0.0:8080`） |
| `CLIPBOARD_DATA_DIR` | `./data` | 数据目录，自动创建 `clipboard.db` 与 `uploads/`（Docker 镜像内默认为 `/data`） |
| `CLIPBOARD_STATIC_DIR` | 空 | 前端构建产物目录（如 `/app/static`）；留空时仅提供 API 与 WebSocket |
| `SITE_URL` | 空 | 公开访问域名/站点地址（如 `https://clip.swanote.com`，亦兼容 `CLIPBOARD_SITE_URL`）；设置后用于生成二维码、分享链接、窗口地址栏显示并自动加入 CORS/WebSocket 白名单，留空时自动回退到局域网 IP 或当前浏览器地址 |
| `CLIPBOARD_CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | 额外允许的来源白名单（逗号分隔）；代码内亦自动允许同源、`localhost` 及私有/CGNAT 内网来源 |
| `CLIPBOARD_TRUST_PROXY` | `0` | 设为 `1` 时信任反向代理转发的真实客户端 IP |

---

## Git 仓库说明（SHA-256）

[github.com/imashen/swanote](https://github.com/imashen/swanote) 使用 **SHA-256** Git 对象格式。克隆或重新初始化本地仓库时请确认使用支持 SHA-256 的 Git 版本（推荐 Git `>= 2.40`）：

```bash
# 重新初始化本地 SHA-256 仓库示例
git init --object-format=sha256 -b main
git remote add origin https://github.com/imashen/swanote.git
```

---

## 主要 API 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查 |
| `GET` | `/api/network` | 获取本机局域网 IP 信息 |
| `GET` | `/api/ws` | 局域网设备发现与 WebRTC 信令 WebSocket |
| `POST` | `/api/rooms` | 创建临时分享码房间 |
| `GET` | `/api/rooms/{code}` | 读取房间信息与条目列表 |
| `PATCH` | `/api/rooms/{code}` | 更新房间权限或访问密码 |
| `DELETE` | `/api/rooms/{code}` | 销毁整个房间 |
| `POST` | `/api/rooms/{code}/release` | 释放空置房间 |
| `POST` | `/api/rooms/{code}/items` | 新增文本或上传文件条目 |
| `PATCH` | `/api/rooms/{code}/items/{itemId}` | 更新单条/单文件精细化权限策略 |
| `POST` | `/api/rooms/{code}/items/{itemId}/access` | 访问受限/计次文本条目（原子扣减） |
| `GET` | `/api/rooms/{code}/items/{itemId}/download` | 下载文件条目（强制附件与安全头） |
| `DELETE` | `/api/rooms/{code}/items/{itemId}` | 删除单条/单文件条目 |

---

## 常用测试与构建命令

```bash
# 后端全量测试（含竞态检测）
cd backend && go test -race -v ./...

# 前端类型检查与生产构建
cd frontend && npm run build

# 后端健康检查
curl http://127.0.0.1:8080/api/health
```
