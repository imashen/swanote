# Stage 1: Build React + TypeScript frontend natively on build host (matches dev Node 26)
FROM --platform=$BUILDPLATFORM node:26-alpine AS frontend-builder
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Cross-compile pure-Go static binary (matches dev Go 1.27, no CGO required for modernc.org/sqlite)
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS backend-builder
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 GOOS=${TARGETOS:-linux} GOARCH=${TARGETARCH:-amd64} \
    go build -trimpath -ldflags="-s -w" -o /out/swanote-server ./cmd/server

# Stage 3: Minimal Alpine runtime image
FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata \
  && addgroup -S swanote \
  && adduser -S -G swanote swanote \
  && mkdir -p /data /app/static \
  && chown -R swanote:swanote /data /app

WORKDIR /app
COPY --from=backend-builder /out/swanote-server /usr/local/bin/swanote-server
COPY --from=frontend-builder /src/frontend/dist /app/static

ENV CLIPBOARD_ADDR=0.0.0.0:8080 \
    CLIPBOARD_DATA_DIR=/data \
    CLIPBOARD_STATIC_DIR=/app/static \
    SITE_URL=""

EXPOSE 8080
VOLUME ["/data"]
USER swanote

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["/usr/local/bin/swanote-server"]
