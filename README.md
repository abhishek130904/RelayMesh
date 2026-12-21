# RelayChat

Horizontally scaled real-time messaging app built with Next.js, Fastify, Socket.IO, Redis, PostgreSQL, S3-compatible object storage, and Caddy.

![Node.js](https://img.shields.io/badge/node-22-339933)
![Server License](https://img.shields.io/badge/server%20package-ISC-lightgrey)

## Overview

RelayChat is a full-stack chat workspace for software engineers and technical reviewers evaluating how real-time messaging scales past a single Node.js process. It runs three stateless Socket.IO application nodes behind a Caddy reverse proxy, synchronizing room messages, direct messages, presence, typing indicators, and delivery receipts through Redis while storing durable history and auth state in PostgreSQL.

- **Live demo:** TODO: add deployed URL (no production deployment URL is configured in this repository).
- **Screenshots / GIFs:** Place assets under `docs/images/`:
  - `docs/images/workspace-light.png` — three-column workspace in light mode
  - `docs/images/workspace-dark.png` — three-column workspace in dark mode
  - `docs/images/architecture-mode.gif` — toggling Architecture Mode and switching nodes across `:3001`, `:4000`, `:5000`
  - `docs/images/status-page.png` — `/status` cluster health screen

## Table of Contents

- [Features](#features)
- [Architecture](#architecture)
- [Authentication and Security](#authentication-and-security)
- [Key Design Decisions and Trade-offs](#key-design-decisions-and-trade-offs)
- [Failure Modes and Resilience](#failure-modes-and-resilience)
- [Scaling Beyond This Project](#scaling-beyond-this-project)
- [Performance](#performance)
- [Getting Started](#getting-started)
- [Configuration](#configuration)
- [Project Structure](#project-structure)
- [API and Realtime Reference](#api-and-realtime-reference)
- [Testing](#testing)
- [Deployment](#deployment)
- [Roadmap and Known Limitations](#roadmap-and-known-limitations)
- [What I Learned](#what-i-learned)
- [License and Acknowledgements](#license-and-acknowledgements)

## Features

### Messaging
- **Monotonic message IDs:** Every message receives a 26-character monotonic Crockford Base32 ULID generated in [`server/src/lib/ulid.ts`](server/src/lib/ulid.ts) for lexicographical time ordering without a central sequence.
- **Idempotent sends:** Clients send a UUID `clientMsgId`, and PostgreSQL enforces uniqueness on `(sender_id, client_msg_id)` so retries return the original saved row without duplicating messages or re-publishing to Redis.
- **Cursor pagination:** History loads newest-first up to 50 messages per page via `id < cursor` against the `(conversation_key, id DESC)` index, triggered automatically by an `IntersectionObserver` sentinel when scrolling upward.
- **Rooms and direct messages:** Default rooms (`general`, `engineering`, `random`) are seeded under a Postgres advisory lock; custom rooms validate against `^[a-z0-9][a-z0-9-]{1,23}$`, and DM conversation keys sort participant IDs canonically (`dm:<idA>:<idB>`).
- **Delivery and read receipts:** `message_receipts` stores per-user `delivered` / `read` state using `ON CONFLICT` updates that never downgrade `read` back to `delivered`.
- **Workspace polish:** The UI groups consecutive messages from the same sender within 5 minutes, renders date separators, reveals timestamps on hover, shows a character counter starting at 1800 of 2000 characters, and supports `Ctrl/Cmd+K` user search.

### Identity and Auth
- **Self-hosted password hashing:** Passwords use Node's built-in `crypto.scrypt` (`N=32768`, `r=8`, `p=2`, 16-byte random salt, 64-byte key) stored in self-describing `scrypt$N$r$p$salt$hash` format and verified via `crypto.timingSafeEqual`.
- **Timing parity on login:** Unknown, passwordless, and guest accounts execute a real `scrypt` verification against an in-memory dummy hash and return the identical error message (`Invalid username or password.`).
- **Rotating refresh tokens:** 256-bit random tokens are sent in an `httpOnly` cookie scoped to `Path=/auth` and stored only as SHA-256 hashes in `refresh_tokens`; rotation runs inside a transaction with `FOR UPDATE OF rt`.
- **Reuse detection:** Replaying any previously rotated or revoked refresh token revokes every active token sharing that `family_id` and returns `401 TOKEN_REUSED`.
- **In-memory access tokens:** 15-minute HS256 JWTs carrying only `{ userId, username }` stay exclusively in JavaScript module memory (`ui/src/lib/api.ts`) and are never written to `localStorage` or `sessionStorage`.
- **Temporary guest accounts:** `POST /auth/guest` creates `guest_<6hex>` accounts expiring in 24 hours; an hourly interval deletes expired guests and stale refresh tokens.
- **Account lockout and rate limits:** A Redis Lua sliding-window counter limits auth and message endpoints; 5 failed logins record attempts (`401`), and the 6th triggers a 15-minute lockout (`429` with `Retry-After`) even for a valid password.
- **Filtered directory search:** `GET /users?q=` excludes the caller, `is_guest = true` accounts, and known load-test usernames (`loadtester`, `burstuser`).

### Realtime and Presence
- **Cross-node Pub/Sub fan-out:** Dedicated Redis publisher and subscriber connections in [`server/src/lib/redis.ts`](server/src/lib/redis.ts) relay room messages, DMs, typing indicators, room additions, presence snapshots, and receipt updates across all three nodes.
- **Presence leases:** Connected sockets are recorded in a Redis sorted set (`chat:presence:leases`) scored by expiry timestamp (`45s` TTL) alongside a metadata hash (`chat:presence:meta`); each node heartbeats every `20s` and prunes expired entries.
- **Socket handshake authentication:** `io.use` verifies the HS256 JWT on every Socket.IO connection; the UI refreshes proactively 60 seconds before expiry and retries once on `Unauthorized`/`expired` `connect_error`.
- **Graceful shutdown reconnect:** Nodes clear their local sockets from Redis on shutdown via `close-with-grace`; the UI explicitly calls `socket.connect()` on `io server disconnect` so clients reconnect through Caddy instead of staying offline.
- **Typing indicators:** Throttled client typing events (`2s` emit interval, `2.5s` stop timer, `3.5s` receiver fallback expiry) broadcast to the active room or recipient via Redis.

### Media
- **Presigned direct uploads:** [`server/src/lib/s3-presign.ts`](server/src/lib/s3-presign.ts) implements AWS Signature V4 (`AWS4-HMAC-SHA256`) presigned `PUT` URLs with zero AWS SDK dependency, expiring in 300 seconds so image bytes go straight from browser to MinIO/S3/R2.
- **Scoped attachment validation:** Upload keys follow `uploads/<userId>/<ulid>.<ext>`, restricted to `image/png`, `image/jpeg`, `image/webp`, and `image/gif` up to 5 MB; Socket.IO message handlers reject keys outside the sender's prefix, `..` traversal, mismatched public URLs, or disallowed MIME types.
- **Clipboard paste and lightbox:** Users can attach files or paste clipboard images directly into the composer and inspect sent images in a modal lightbox.

### Operations and Observability
- **Dependency-aware health checks:** `GET /healthcheck` checks Postgres (`SELECT 1`, 2s timeout) and caches `redis.ping()` for 30s unless `?deep=1` is passed, returning `200` or `503`.
- **Structured logging:** Fastify uses Pino with `X-Request-Id` propagation (reusing incoming IDs up to 64 chars or generating a UUID) and redacts `req.headers.authorization`, `req.headers.cookie`, `body.password`, and `res.headers['set-cookie']`.
- **Cache telemetry headers:** History responses return `X-Cache-Status` (`redis-cache` or `postgres`), `X-Node-Port`, and `X-Latency-Ms`.
- **Architecture Mode (off by default):** Toggling `Architecture` in `/app` opens a developer panel showing the active node port, transport, socket ID, live `/healthcheck` dependency status, online count, per-node message counts, node switcher, and recent cache/Postgres/Pub/Sub/upload events.
- **Status page:** [`ui/src/app/status/page.tsx`](ui/src/app/status/page.tsx) probes Caddy and each local node endpoint (or the configured cloud API) with latency and dependency state.

## Architecture

### High-Level Topology

```mermaid
flowchart LR
  Browser["Browser (Next.js UI)"] -->|"HTTP + WS (:80)"| Caddy["Caddy LB (ip_hash)"]
  Browser -->|"Direct PUT (presigned URL)"| MinIO["MinIO / S3 / R2"]

  Caddy --> N1["chat-app-1 (:3001)"]
  Caddy --> N2["chat-app-2 (:4000)"]
  Caddy --> N3["chat-app-3 (:5000)"]

  N1 --> Redis["Redis 7 (Pub/Sub, Cache, Presence, Rate Limits)"]
  N2 --> Redis
  N3 --> Redis

  N1 --> PG["PostgreSQL 16 (Users, Tokens, Rooms, Messages, Receipts)"]
  N2 --> PG
  N3 --> PG

  N1 -.->|"SigV4 presign"| MinIO
```

### Components

| Component | Responsibility | Why It Was Chosen |
| --- | --- | --- |
| Next.js 16 UI (`ui/`) | Auth screens, 3-column workspace, in-memory token store, Architecture Mode, `/status` | App Router, React 19, Tailwind CSS 4, `next/font` |
| Caddy 2.7.3 (`server/Caddyfile`) | Reverse proxy on `:80`, `ip_hash` sticky routing, active `/healthcheck` every `10s`, `fail_duration 15s` | Minimal config and automatic HTTPS when `:80` is replaced with a domain |
| Fastify 5 + Socket.IO 4 (`server/`) | REST API, WebSocket gateway, Ajv schema validation, Pino logging, graceful shutdown | Low overhead HTTP server, built-in JSON Schema validation, explicit event rooms |
| Redis 7 (`ioredis`) | Pub/Sub relay, newest-50 list cache, ZSET presence leases, Lua sliding-window rate limits | Atomic Lua execution and sub-millisecond in-memory operations shared by all nodes |
| PostgreSQL 16 (`pg`) | Durable store for users, refresh token families, rooms, messages, and receipts | ACID transactions (`FOR UPDATE` token rotation), partial unique indexes, FK constraints |
| MinIO / S3-compatible storage | Stores image attachments uploaded directly via SigV4 presigned `PUT` URLs | Keeps binary files out of Postgres and Node.js memory |

### Cross-Node Direct Message Flow

```mermaid
sequenceDiagram
  participant A as User A (Node 1)
  participant N1 as chat-app-1 (:3001)
  participant R as Redis
  participant PG as PostgreSQL
  participant N3 as chat-app-3 (:5000)
  participant B as User B (Node 3)

  A->>N1: emit chat:dm-message (toUserId, message, clientMsgId)
  N1->>R: Lua sliding-window check (rl:msg:userA)
  N1->>PG: INSERT messages ON CONFLICT (sender_id, client_msg_id) DO NOTHING
  alt New message
    PG-->>N1: Inserted row (ULID id)
    N1->>R: Pipeline LPUSHX + LTRIM(0,49) + EXPIRE(3600)
    N1->>R: PUBLISH chat:dm-message
    R-->>N1: Deliver message payload
    R-->>N3: Deliver message payload
    N1-->>A: emit chat:dm-message (port 3001)
    N3-->>B: emit chat:dm-message (port 5000)
  else Duplicate clientMsgId
    PG-->>N1: SELECT existing row (skip Redis publish)
  end
  N1-->>A: ack (ok: true, id, createdAt)
  B->>N3: emit chat:message-ack (messageIds, status: read)
  N3->>PG: UPSERT message_receipts (never downgrades read)
  N3->>R: PUBLISH chat:receipt-updated
  R-->>N1: Deliver receipt event
  N1-->>A: emit chat:receipt-updated
```

### Reconnect Behavior (Actual Implementation)

```mermaid
sequenceDiagram
  participant UI as Browser Client
  participant Caddy as Caddy LB
  participant N2 as Healthy Node

  Note over UI,Caddy: Active node shuts down (io server disconnect)
  UI->>UI: Set banner to Reconnecting, wait 400ms, call socket.connect()
  UI->>Caddy: WebSocket handshake (auth callback reads in-memory token)
  Caddy->>N2: Route to healthy upstream
  alt Token expired on handshake
    N2-->>UI: connect_error (Unauthorized)
    UI->>Caddy: POST /auth/refresh (httpOnly cookie)
    Caddy->>N2: Rotate refresh token
    N2-->>UI: New accessToken + rotated cookie
    UI->>Caddy: Reconnect with new accessToken
  end
  N2-->>UI: connect
  UI->>N2: emit chat:join-room (active room)
  Note over UI,N2: Gap-free catch-up (id > lastSeenId) is not implemented yet
```

### Data Model

Schema migrations run on startup inside [`server/src/db/postgres.ts`](server/src/db/postgres.ts), serialized with `pg_advisory_lock(8842101)` so all three nodes can boot concurrently against an empty database.

```mermaid
erDiagram
  users ||--o{ refresh_tokens : "has"
  users ||--o{ rooms : "creates"
  users ||--o{ messages : "sends"
  users ||--o{ messages : "receives"
  rooms ||--o{ messages : "contains"
  messages ||--o{ message_receipts : "tracks"
  users ||--o{ message_receipts : "acknowledges"
  refresh_tokens ||--o| refresh_tokens : "replaced_by"

  users {
    text id PK
    text username
    text email
    text password_hash
    text display_name
    boolean is_guest
    timestamptz guest_expires_at
    timestamptz created_at
    timestamptz last_login_at
  }

  refresh_tokens {
    text id PK
    text user_id FK
    text token_hash UK
    text family_id
    timestamptz expires_at
    timestamptz revoked_at
    text replaced_by FK
    timestamptz created_at
    text user_agent
    text ip
  }

  rooms {
    text id PK
    text created_by FK
    timestamptz created_at
  }

  messages {
    text id PK
    text conversation_key
    text scope
    text room_id FK
    text sender_id FK
    text sender_username
    text recipient_id FK
    text body
    jsonb attachment
    text client_msg_id
    timestamptz created_at
  }

  message_receipts {
    text message_id PK
    text user_id PK
    text status
    timestamptz updated_at
  }
```

Key indexes and why they exist:
- `idx_users_username_lower` — unique index on `LOWER(username)` enforces case-insensitive uniqueness.
- `idx_users_email_lower` — partial unique index on `LOWER(email) WHERE email IS NOT NULL` allows optional emails while preventing duplicates.
- `idx_users_guest_expires` — partial index on `guest_expires_at WHERE is_guest = TRUE` keeps hourly guest cleanup scoped to guest rows.
- `idx_refresh_tokens_family` and `idx_refresh_tokens_user` — support instant family revocation on token reuse and `logout-all`.
- `idx_messages_conv_id` — composite index on `(conversation_key, id DESC)` powers reverse chronological cursor pagination without sorting.
- `idx_messages_sender_client_id` — partial unique index on `(sender_id, client_msg_id) WHERE client_msg_id IS NOT NULL` backs idempotent sends.
- `idx_message_receipts_msg` — speeds up receipt enrichment via `ANY($1)`.

## Authentication and Security

### Auth Flow

```mermaid
sequenceDiagram
  participant UI as Next.js UI
  participant API as Fastify Node
  participant R as Redis
  participant DB as PostgreSQL

  UI->>API: POST /auth/register or /auth/login
  API->>R: IP sliding-window + lockout check
  API->>DB: Read/insert user (scrypt hash)
  API->>DB: Insert SHA-256(refreshToken) + family_id
  API-->>UI: 200/201 { accessToken (15m), user } + Set-Cookie (httpOnly)

  UI->>API: API / Socket.IO with Bearer accessToken
  UI->>API: POST /auth/refresh (cookie, single-flight in UI)
  API->>DB: BEGIN, SELECT ... FOR UPDATE OF rt
  alt Token already revoked
    API->>DB: UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1
    API->>DB: COMMIT
    API-->>UI: 401 TOKEN_REUSED (clear cookie)
  else Active token
    API->>DB: Insert replacement, mark old revoked_at + replaced_by, COMMIT
    API-->>UI: 200 new accessToken + rotated cookie
  end

  UI->>API: POST /auth/logout or /auth/logout-all
  API->>DB: Revoke current token or all user tokens
  API-->>UI: 200 { ok: true } (clear cookie)
```

### Security Controls

| Mechanism | Implementation Details |
| --- | --- |
| Password hashing | `crypto.scrypt` with `N=32768`, `r=8`, `p=2`, 16-byte random salt, 64-byte derived key, `maxmem=64 MiB`; compared via `crypto.timingSafeEqual`. Format: `scrypt$N$r$p$salt$hash`. |
| Access tokens | HS256 JWT signed with `JWT_SECRET` (required in production), `15m` expiry (`900s`), payload contains `{ userId, username, iat, exp }` only; stored in JS memory only. |
| Refresh tokens | 256-bit random `base64url` string; SHA-256 hash stored in `refresh_tokens`; `7d` TTL (`24h` for guests). |
| Cookie attributes | Name `relaychat_refresh`, `HttpOnly`, `Path=/auth`, `SameSite` (`lax` default; `none` forces `Secure=true`), `Secure` (`false` in dev, `true` in prod), optional `Domain`. |
| Rate limits & lockout | Redis Lua sliding window: register `10/60s` IP and `5/60s` username; login `20/60s` IP + `15m` lockout after `5` failed attempts (`6th` returns `429` + `Retry-After`); refresh `30/60s` IP; guest `10/60s` IP; uploads `10/60s` user; messages `10/10s` user. |
| Socket handshake | `io.use` rejects missing, malformed, bad-signature, or expired JWTs before registering listeners. |
| Authorization | `POST /uploads/presign` derives key prefix from JWT `userId`; message handlers reject attachments outside `uploads/<userId>/`; `GET /conversations/dm/:peerId/messages` computes the canonical key from JWT `userId` and `:peerId`; `recordReceipts` restricts updates to `sender_id <> actor` and `(scope = 'room' OR recipient_id = actor)`. |
| Log redaction | Pino redacts `req.headers.authorization`, `req.headers.cookie`, `body.password`, and `res.headers['set-cookie']`; message bodies are never logged. |

### Threat Model

- **Defended against:**
  - *Credential stuffing and brute force:* IP limits, per-username lockout after 5 failures, `scrypt` cost factor, and dummy verification against unknown users.
  - *Long-lived token theft via XSS:* Refresh token is `httpOnly` (unreadable from JS) and access tokens expire in 15 minutes and stay out of `localStorage`/`sessionStorage`.
  - *Refresh token replay:* Single-use rotation inside a `FOR UPDATE` row lock; replaying a revoked token invalidates the entire token family.
  - *Sender / upload impersonation:* Identity always comes from the verified JWT payload, never from client-supplied `userId` fields; attachment keys must match `uploads/<userId>/`.
  - *CORS abuse:* Expressive `CORS_ORIGIN` allowlist with `credentials: true`.
- **Explicitly out of scope (not implemented):**
  - End-to-end encryption (messages are stored in plaintext in Postgres and cached in Redis).
  - CSRF tokens beyond `SameSite` cookies (when `COOKIE_SAMESITE=none` is used in cross-site production, `/auth/refresh` and `/auth/logout` rely on CORS and cookie scoping).
  - Room-level ACLs / private invite-only rooms (any authenticated user can join and read any valid room name).
  - Private signed `GET` URLs for media (when `S3_AUTO_CREATE_BUCKET=true`, `ensureS3Bucket` configures public-read `s3:GetObject` on the bucket).
  - Email verification, MFA, OAuth/SSO, and malware scanning of uploaded images.

## Key Design Decisions and Trade-offs

| Decision | Alternatives Considered | Why This Choice | Downside |
| --- | --- | --- | --- |
| Redis Pub/Sub for node fan-out | Redis Streams, Kafka, Socket.IO Redis Adapter | Simple fire-and-forget broadcast across 3 nodes with minimal operational overhead | No durability or replay; if a node disconnects from Redis or restarts mid-publish, in-flight events are dropped |
| Caddy `ip_hash` sticky sessions | Round-robin, least-connections, WebSocket-only | Keeps Engine.IO HTTP long-polling fallback pinned to the same node without extra state | Users behind shared NATs can skew onto one node; dropping that node disconnects everyone pinned to it |
| Monotonic ULIDs as message PKs | UUIDv4, Postgres `BIGSERIAL`, Snowflake | Time-sortable strings generated client-independent in app code; work directly as keyset cursors | Larger index footprint (26 bytes text) than 8-byte integer; monotonic state is per-process (cross-node same-ms ties order randomly) |
| Client-supplied `clientMsgId` idempotency | Deduplicating by message text/time, no dedup | Partial unique index `(sender_id, client_msg_id)` guarantees at-most-once storage across retries | Clients must generate and retain `clientMsgId` across retries; duplicate acks skip re-publish |
| Cache-aside list with `LPUSHX` and `3600s` TTL | Write-through `LPUSH`, caching on every page, no cache | `LPUSHX` only updates already-warmed caches so a single write never creates an incomplete 1-item cache page | First read after cold start or eviction hits Postgres; receipts are queried from Postgres even on cache hits |
| Redis ZSET presence leases (`45s` TTL / `20s` heartbeat) | `SETEX` per socket, Socket.IO connect/disconnect only | Crashed nodes stop heartbeating and expire automatically instead of leaving users permanently online | Up to `45s` lag before a dead node's users disappear; `refreshAndPrune` only runs if the node has local sockets |
| Lua sliding-window rate limiter | Fixed-window `INCR`, token bucket in app memory | Single atomic Redis script avoids read-modify-write races across 3 nodes and eliminates boundary bursts | Stores one ZSET member per request in window; fails open when Redis is unreachable |
| Direct SigV4 presigned `PUT` uploads | Proxying multipart files through Fastify, `@aws-sdk/client-s3` | Keeps image bytes off Node.js memory and avoids heavy SDK dependencies | Bucket policy uses public-read `GetObject`; local `S3_ENDPOINT` vs `S3_INTERNAL_ENDPOINT` requires careful env setup |
| Self-built `scrypt` + JWT + rotating cookies | Firebase Auth, Auth0, Clerk, `bcrypt` | Demonstrates end-to-end auth internals (OWASP `scrypt`, family revocation, lockout) with zero external auth vendor | No built-in email verification, password reset, MFA, or key rotation; higher security maintenance burden |

## Failure Modes and Resilience

| Failure | What the System Does Today | Known Gaps |
| --- | --- | --- |
| Single app node crashes or stops | Caddy active healthcheck (`10s`) and passive fail (`max_fails 1`, `fail_duration 15s`, `lb_try_duration 3s`) shift traffic to healthy nodes; graceful shutdown cleans local presence and sends `io server disconnect`, triggering UI reconnect after `400ms`. | Clients do not run an `after=<lastSeenId>` catch-up fetch on reconnect; messages sent during the brief drop are missed live until reload/history fetch. Hard crashes leave presence stale up to `45s`. |
| Redis goes down | `/healthcheck` returns `503`. `RateLimitService.consume` and `checkLock` fail open (allow requests) and log an error via Pino. | Pub/Sub cross-node fan-out stops, room/message cache reads fail, presence updates break, and login lockout temporarily stops enforcing. |
| PostgreSQL goes down | `/healthcheck` returns `503` (2s timeout on `SELECT 1`). Message saves fail with `ack: { ok: false }`, and auth endpoints return `500`. | No circuit breaker, offline outbox queue, or read-only fallback mode. |
| Partition between one node and Redis | That node stops receiving Pub/Sub broadcasts and stops refreshing its local presence leases; after `45s`, peer nodes prune its sockets. | Node still serves HTTP if Postgres is reachable; `/healthcheck` only pings Redis every `30s` unless `?deep=1` is queried, delaying Caddy eviction. |
| Access token expires on a live socket | UI schedules proactive `POST /auth/refresh` 60s before expiry; if a reconnect hits `Unauthorized`/`expired`, UI refreshes once and retries `socket.connect()`. | Already-open sockets are not forcibly kicked mid-connection when an access token expires or `logout-all` runs (only new handshakes and REST requests re-verify). |
| Duplicate message send / retry | Postgres `ON CONFLICT (sender_id, client_msg_id) DO NOTHING` returns the original row with `duplicate: true`; server skips Redis `LPUSHX` and Pub/Sub publish, and returns `ack: { ok: true, id }`. | Only deduplicates when the client supplies a non-empty `clientMsgId`. |

## Scaling Beyond This Project

> The items below are **design discussion only** and are **not implemented** in this repository.

- **~10k users:** Add Postgres connection pooling (PgBouncer), separate Redis Pub/Sub from cache/rate-limit instances, switch Caddy from `ip_hash` to WebSocket-first routing with least-connections, and move expired guest/token cleanup out of app nodes to a single worker.
- **~100k users:** Add Postgres read replicas for history reads, partition `messages` by month or hash of `conversation_key`, replace Redis Pub/Sub with Redis Streams or Kafka (partitioned by `conversation_key`) for replayable fan-out, adopt RS256/EdDSA JWTs with JWKS key rotation, and put a CDN in front of private signed media URLs.
- **~1M users:** Split stateful WebSocket connection gateways from stateless messaging/auth services, shard `messages` and `message_receipts` across Postgres clusters by `conversation_key`, deploy Redis Cluster or a dedicated presence service (avoiding O(N) `ZRANGE` + `HMGET` full snapshots on every connect/disconnect), and replace full presence broadcasts with friend/room-scoped subscriptions.

## Performance

### Methodology

- Load script: [`server/scripts/load-test.mjs`](server/scripts/load-test.mjs) (Node `fetch` + `perf_hooks` worker pool).
  - Benchmarks `GET /healthcheck` (200 requests, concurrency 25).
  - Creates one guest session (`POST /auth/guest`), warms `room:general` cache once, then benchmarks `GET /conversations/room/general/messages?limit=30` (150 requests, concurrency 20).
- Machine specs: 13th Gen Intel Core i7-13620H, 15.6 GB RAM, Windows 11 Home Single Language (Docker Desktop: 16 CPUs, 7.6 GiB RAM)
- Run command (with Docker stack up):

```bash
cd server
pnpm loadtest
```

Override target URL with `LOADTEST_URL=http://localhost:3001 pnpm loadtest`.

### Results

All numbers below will come from a single machine running all containers (Caddy, 3 nodes, Redis, Postgres, MinIO) and are not representative of distributed production traffic.

| Scenario | Concurrency | Total | Throughput | p50 (ms) | p95 (ms) | p99 (ms) | Command |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Concurrent WebSocket connections held | TBD | TBD | TBD | TBD | TBD | TBD | No script in repo yet (`TODO: add WS soak script`) |
| Cross-node message latency (Node 1 -> Node 3) | TBD | TBD | TBD | TBD | TBD | TBD | No script in repo yet (`TODO: add WS latency script`) |
| Messages per second across cluster | TBD | TBD | TBD | TBD | TBD | TBD | No script in repo yet |
| History read throughput (warm Redis cache) | 20 | 150 | 1427.1 req/s (150/150 hits, 0 failed) | 12.98 | 16.3 | 16.87 | `cd server && pnpm loadtest` |
| History read throughput (cold Postgres miss) | TBD | TBD | TBD | TBD | TBD | TBD | No cold-cache flag in `load-test.mjs` yet |
| `GET /healthcheck` (Caddy, 3 nodes) | 25 | 200 | 1255.7 req/s (0 failed) | 10.6 | 53.25 | 64.03 | `cd server && pnpm loadtest` |
| Failover recovery time after killing active node | 1 | TBD | TBD | TBD | TBD | TBD | Stop active container while connected to `:80` |

## Getting Started

### Prerequisites

- Docker Desktop (or Docker Engine with Compose v2)
- Node.js 22+
- `pnpm` 12.x (`packageManager: pnpm@12.29.0` in both `server/package.json` and `ui/package.json`)

### 1. Clone and copy environment files

```bash
git clone https://github.com/abhishek130904/RelayMesh.git
cd RelayMesh
cp server/.env.example server/.env
cp ui/.env.example ui/.env.local
```

On Windows PowerShell:

```powershell
Copy-Item server\.env.example server\.env
Copy-Item ui\.env.example ui\.env.local
```

Generate a random `JWT_SECRET` and set it in `server/.env`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 2. Start the backend cluster

`chat-app-1` builds the shared `relaychat-server:latest` image; `chat-app-2` and `chat-app-3` reuse it (`pull_policy: never`). Schema migrations, default rooms (`general`, `engineering`, `random`), and MinIO bucket creation (`relaychat-media`) run automatically on boot.

```bash
cd server
docker compose up -d --build
```

Verify Caddy and dependencies:

```bash
curl "http://localhost/healthcheck?deep=1"
```

### 3. Start the Next.js UI

```bash
cd ../ui
pnpm install
pnpm dev
```

### Local URLs and Ports

| Service | URL / Port |
| --- | --- |
| Next.js UI | `http://localhost:3000` |
| Node status page | `http://localhost:3000/status` |
| Caddy load balancer | `http://localhost` (`:80`, `:443`) |
| `chat-app-1` / `chat-app-2` / `chat-app-3` | `http://localhost:3001`, `:4000`, `:5000` |
| PostgreSQL 16 | `localhost:5432` |
| Redis 7 | `localhost:6379` |
| MinIO S3 API / Console | `http://localhost:9000` / `http://localhost:9001` |

To log in: open `http://localhost:3000`, choose **Create account** (username 3–20 alphanumeric/underscore, password min 10 chars, optional email), or click **Try as guest** for a 24-hour temporary session.

### Troubleshooting

- **Stale process shadowing port `3001`:** On Windows, an older host `pnpm dev` (`node.exe`) listening on `0.0.0.0:3001` intercepts IPv4 traffic before Docker's `[::]:3001`. Inspect with `Get-NetTCPConnection -LocalPort 3001 -State Listen` and stop the stray PID, or connect through Caddy (`http://localhost`).
- **Cookies not sent across origins:** `COOKIE_SAMESITE=none` forces `COOKIE_SECURE=true`, which browsers only send over HTTPS. Keep `COOKIE_SECURE=false` and `COOKIE_SAMESITE=lax` on `http://localhost`, and list the UI origin in `CORS_ORIGIN`.
- **Caddy returns `503` immediately after compose up:** Caddy probes `/healthcheck` every `10s`; if it probed while containers were booting, wait up to `10s` or run `docker compose restart caddy`.
- **Windows PowerShell quirks:** PowerShell 5.1 does not support `&&` chaining (use `;` and check `$LASTEXITCODE`) and cannot execute `.sh` scripts directly. `docker compose` writes progress to stderr, which is normal when `$LASTEXITCODE` is `0`.
- **UI env changes ignored:** Next.js loads `ui/.env.local` on startup only; restart `pnpm dev` after editing `NEXT_PUBLIC_SOCKET_URL`.

## Configuration

<details>
<summary>Full environment variable reference (from <code>server/.env.example</code>, <code>ui/.env.example</code>, <code>server/src/config/env.ts</code>, and <code>server/docker-compose.yml</code>)</summary>

### Server (`server/.env`)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | Sets prod defaults (`JWT_SECRET` required, `COOKIE_SECURE` defaults to `true`). |
| `PORT` | No | `3001` | HTTP/Socket.IO port (overridden per node in `docker-compose.yml`). |
| `HOST` | No | `0.0.0.0` | Listen address. |
| `LOG_LEVEL` | No | `info` | Pino log level (read in `server/src/app.ts`). |
| `CORS_ORIGIN` | No | `http://localhost:3000` | Allowed origin or comma-separated origins for CORS with credentials. |
| `REDIS_URL` | Yes (host dev) | `redis://redis:6379` (Docker) | Redis connection string (`UPSTASH_REDIS_REST_URL` also accepted as fallback in `env.ts`). |
| `CLOUD_REDIS_URL` | No | unset | Overrides `REDIS_URL` inside `docker-compose.yml` (e.g. Upstash `rediss://...`). |
| `DATABASE_URL` | Yes (host dev) | local Postgres (Docker) | PostgreSQL connection string; SSL auto-enabled for `sslmode=require`, `.neon.tech`, or `.supabase.co`. |
| `CLOUD_DATABASE_URL` | No | unset | Overrides `DATABASE_URL` inside `docker-compose.yml` (e.g. Neon/Supabase). |
| `JWT_SECRET` | Yes in prod | dev fallback string | Shared HS256 secret across all server nodes. |
| `COOKIE_SECURE` | No | `false` dev / `true` prod | Sets `Secure` attribute on `relaychat_refresh` cookie. |
| `COOKIE_SAMESITE` | No | `lax` | `lax`, `strict`, or `none` (`none` forces `Secure=true`). |
| `COOKIE_DOMAIN` | No | empty | Optional cookie `Domain` attribute. |
| `S3_ENDPOINT` | No | `http://localhost:9000` (Docker) | Public-facing S3 endpoint used when signing browser `PUT` URLs. |
| `S3_INTERNAL_ENDPOINT` | No | `S3_ENDPOINT` (`http://minio:9000` in Docker) | Endpoint used by the server to initialize the bucket from inside Docker. |
| `S3_REGION` | No | `us-east-1` | Region for AWS Signature V4 signing. |
| `S3_BUCKET` | No | `relaychat-media` (Docker) | Bucket name (if any of endpoint/bucket/keys is omitted, uploads return `503`). |
| `S3_ACCESS_KEY_ID` | No | `relaychat` (Docker) | S3/MinIO access key ID. |
| `S3_SECRET_ACCESS_KEY` | No | `relaychat123` (Docker) | S3/MinIO secret key. |
| `S3_PUBLIC_URL` | No | `${S3_ENDPOINT}/${S3_BUCKET}` | Public base URL stored in message attachment metadata. |
| `S3_AUTO_CREATE_BUCKET` | No | `false` (`true` in Docker) | Runs `ensureS3Bucket` on startup with public-read `s3:GetObject` policy. |

### Frontend (`ui/.env.local`)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SOCKET_URL` | No | `http://localhost` | Backend REST and Socket.IO base URL (Caddy `:80` locally, API URL in prod). |
| `NEXT_PUBLIC_REPO_URL` | No | `https://github.com/abhishek130904/RelayMesh` | Repository URL linked from the landing page footer. |

</details>

## Project Structure

```text
.
├── README.md
├── server/
│   ├── Caddyfile                   # Reverse proxy config (ip_hash + /healthcheck)
│   ├── Dockerfile                  # Two-stage Node 22 Alpine build with pnpm cache mount
│   ├── docker-compose.yml          # Postgres, Redis, MinIO, 3 app nodes, Caddy
│   ├── scripts/
│   │   └── load-test.mjs           # Healthcheck & cached history HTTP benchmark script
│   ├── tests/
│   │   ├── auth.test.ts            # scrypt, JWT, refresh rotation & family reuse tests
│   │   ├── messages.test.ts        # Idempotency, ULID pagination, receipt & upload auth tests
│   │   └── rate-limit.test.ts      # Sliding window and 6th-attempt lockout tests
│   └── src/
│       ├── app.ts                  # Fastify assembly, Pino logger, CORS, cookies, error handler
│       ├── main.ts                 # Startup, heartbeat/cleanup intervals, graceful shutdown
│       ├── config/env.ts           # Constants, rate limits, env parsing
│       ├── db/postgres.ts          # pg pool + advisory-locked schema migrations
│       ├── lib/                    # auth, password, redis, s3-presign, ulid helpers
│       ├── schemas/auth.schema.ts  # Fastify Ajv request schemas
│       ├── routes/                 # auth, chat, health, upload HTTP routes
│       ├── services/               # message, presence, rate-limit, room, token, user services
│       └── socket/                 # handlers.ts (auth + events) and pubsub.ts (Redis relay)
└── ui/
    ├── next.config.ts              # Next.js 16 config (cacheComponents, reactCompiler)
    └── src/
        ├── app/                    # /, /login, /register, /app, /status routes + globals.css
        ├── components/auth/        # Shared login/register form with 429 countdown
        ├── components/chat/        # Workspace, sidebar, message list, composer, modals, arch panel
        ├── components/ui/          # 11 reusable design-system primitives
        ├── hooks/use-theme.ts      # Light/dark/system theme hook (localStorage: relaychat_theme)
        ├── lib/                    # api.ts (in-memory token + single-flight refresh), auth-context
        └── types/chat.ts           # Shared event/DTO types and node presets
```

## API and Realtime Reference

<details>
<summary>REST endpoints</summary>

| Method | Path | Auth | Rate Limit | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/healthcheck` | None | None | Checks Postgres and cached Redis ping (`?deep=1` forces live ping). Returns `200` or `503`. |
| `POST` | `/auth/register` | None | `10/60s` IP, `5/60s` username | Creates account (`username`, `password`, optional `email`). Returns `201 { accessToken, expiresIn, user }` + cookie. |
| `POST` | `/auth/login` | None | `20/60s` IP, lockout `5` fails / `15m` | Verifies username or email + password. Generic `401` on failure; `429` + `Retry-After` on lockout. |
| `POST` | `/auth/refresh` | Cookie (`relaychat_refresh`) | `30/60s` IP | Rotates refresh token; reuse revokes entire `family_id` (`401 TOKEN_REUSED`). |
| `POST` | `/auth/logout` | Cookie (optional) | None | Revokes current refresh token and clears cookie. |
| `POST` | `/auth/logout-all` | Bearer JWT | None | Revokes all active refresh tokens for the user and clears cookie. |
| `POST` | `/auth/guest` | None | `10/60s` IP | Creates temporary guest account expiring in `24h`. |
| `GET` | `/auth/me` | Bearer JWT | None | Returns `{ user }` for the current token (rejects expired guests). |
| `PATCH` | `/auth/me` | Bearer JWT | None | Updates `displayName` (2–32 chars). |
| `GET` | `/users?q=` | Bearer JWT | None | Searches non-guest accounts (limit 25), excluding self, `loadtester`, `burstuser`. |
| `GET` | `/conversations` | Bearer JWT | None | Returns started DM summaries (`peerUserId`, `peerUsername`, `peerDisplayName`, `lastMessageAt`, `lastMessagePreview`). |
| `GET` | `/conversations/:scope/:targetId/messages` | Bearer JWT | None | Returns `{ messages, nextCursor, hasMore, source, latencyMs, port }` + `X-Cache-Status`, `X-Node-Port`, `X-Latency-Ms`. |
| `POST` | `/uploads/presign` | Bearer JWT | `10/60s` user | Issues SigV4 presigned `PUT` URL (`300s` expiry) for `uploads/<userId>/<ulid>.<ext>`. |

</details>

<details>
<summary>Socket.IO events (handshake requires <code>auth: { token }</code> or <code>Authorization: Bearer</code>)</summary>

| Event | Direction | Payload Shape | Ack Behavior |
| --- | --- | --- | --- |
| `chat:join-room` | Client -> Server | `{ roomId }` | `{ ok, roomId?, error? }` — adds room to Postgres/Redis and broadcasts `chat:rooms-updated` if new |
| `chat:leave-room` | Client -> Server | `{ roomId }` | No ack (ignored for `general`) |
| `chat:room-message` | Bidirectional | C->S `{ roomId, message, attachment?, clientMsgId? }`; S->C adds `id`, `conversationKey`, `scope`, `userId`, `username`, `createdAt`, `port`, `receiptStatus` | `{ ok, id?, createdAt?, error?, rateLimited?, retryAfterMs? }` (`10/10s` user limit) |
| `chat:dm-message` | Bidirectional | C->S `{ toUserId, message, attachment?, clientMsgId? }`; S->C adds `id`, `conversationKey`, `scope`, `fromUserId`, `fromUsername`, `toUserId`, `createdAt`, `port`, `receiptStatus` | `{ ok, id?, createdAt?, error?, rateLimited?, retryAfterMs? }` (`10/10s` user limit) |
| `chat:typing` | Bidirectional | C->S `{ scope, targetId, isTyping }`; S->C `{ scope, roomId?, toUserId?, userId, username, isTyping }` | No ack |
| `chat:message-ack` | Client -> Server | `{ messageIds: string[], status: "delivered" | "read" }` | No ack (persists receipts and publishes `chat:receipt-updated` to sender) |
| `chat:receipt-updated` | Server -> Client | `{ conversationKey, scope, roomId, senderId, recipientId, messageIds, status }` | Server push |
| `chat:presence-updated` | Server -> Client | `{ users: [{ userId, username, socketsCount, ports }], totalUsers, totalSockets }` | Server push |
| `chat:rooms-updated` | Server -> Client | `{ rooms: string[] }` | Server push |
| `chat:rate-limited` | Server -> Client | `{ error, retryAfterMs, limit, windowMs }` | Server push on message limit hit |

</details>

## Testing

### Unit Tests

Tests run with Node's built-in test runner via `tsx` (`server/package.json`) using lightweight in-memory fakes for Postgres and Redis so they run offline without Docker:

```bash
cd server
pnpm test
pnpm build
```

Coverage:
- [`server/tests/auth.test.ts`](server/tests/auth.test.ts) — `scrypt` per-user salt/format/verification, malformed hashes, dummy hash execution, JWT payload/signature checks, refresh token rotation, reuse revoking entire family, `logout`, and `logout-all`.
- [`server/tests/rate-limit.test.ts`](server/tests/rate-limit.test.ts) — sliding-window limit enforcement, `retryAfterMs`, 6th failed login lockout, and reset.
- [`server/tests/messages.test.ts`](server/tests/messages.test.ts) — `clientMsgId` idempotency, monotonic ULID ordering, cursor pagination + Redis cache hit after warm-up, symmetric DM keys, receipt `actorUserId` scoping, and attachment authorization (prefix, traversal, MIME, size).

### Frontend Checks

```bash
cd ui
pnpm exec tsc --noEmit
pnpm lint
pnpm build
```

### Load Test

```bash
cd server
pnpm loadtest
```

### Manual Failover Checklist

No automated failover test script is checked into this repository. To verify failover manually:
1. Start the Docker cluster (`cd server && docker compose up -d --build`) and UI (`cd ui && pnpm dev`).
2. Sign in at `http://localhost:3000/app` using the default Caddy LB URL (`http://localhost`).
3. Toggle **Architecture** in the top bar and note the active node port (`:3001`, `:4000`, or `:5000`).
4. Stop the matching container (`docker stop server-chat-app-1-1`, `-2-1`, or `-3-1`).
5. Confirm the **Reconnecting...** banner appears briefly, then disappears without redirecting to `/login`, and that sending a message succeeds on a different node port.
6. Restart the stopped container (`docker start <container>`).

## Deployment

> **TODO:** Replace the placeholders below with your actual live deployment URLs once deployed. No `render.yaml`, `vercel.json`, or GitHub Actions workflow exists in this repo.

For deploying separate UI and API domains:
- **Database / Redis / Object storage:** Any managed PostgreSQL 16+ (SSL auto-enabled for `sslmode=require`, `.neon.tech`, `.supabase.co`), Redis 7+ (`rediss://...`), and S3-compatible bucket (Cloudflare R2, AWS S3, Supabase S3) with bucket CORS allowing `PUT` from the UI origin.
- **API via Caddy with HTTPS:** Replace `:80` in [`server/Caddyfile`](server/Caddyfile) with your API domain (e.g. `api.example.com`) and remove `{ debug }` for automatic Let's Encrypt TLS termination.
- **API env for separate UI/API domains:** Set `NODE_ENV=production`, `CORS_ORIGIN=https://<ui-domain>`, `COOKIE_SECURE=true`, `COOKIE_SAMESITE=none`, and a freshly generated `JWT_SECRET` shared by all nodes.
- **UI env:** Set `NEXT_PUBLIC_SOCKET_URL=https://<api-domain>` and `NEXT_PUBLIC_REPO_URL`.
- **Secrets checklist:**
  - Verify `server/.env` and `ui/.env.local` remain gitignored (`git status`).
  - Rotate any Redis/Postgres/S3 credentials ever printed locally or in logs.
  - Set `S3_AUTO_CREATE_BUCKET=false` in production and manage bucket policies explicitly.
  - Use a non-default `JWT_SECRET` (startup exits in `NODE_ENV=production` if missing).

## Roadmap and Known Limitations

- **Default rooms mismatch:** [`server/src/config/env.ts`](server/src/config/env.ts) seeds `["general", "engineering", "random"]`, while initial React state in [`ui/src/components/chat/chat-room.tsx`](ui/src/components/chat/chat-room.tsx) starts with `["general", "random", "dev"]` until `chat:rooms-updated` arrives.
- **Error payload inconsistency:** Upload routes (`server/src/routes/upload.routes.ts`) omit the `code` field on `400` and `429` JSON responses (unlike auth and chat routes).
- **No gap-free reconnect sync:** Reconnecting re-joins the active room but does not fetch messages with `id > lastSeenId` missed during the disconnect window.
- **No room leave UI:** Server implements `chat:leave-room`, but the sidebar does not expose a button to leave custom rooms.
- **No email verification or password reset:** Registration accepts an optional email string without sending verification mail or reset flows.
- **No full-text message search, mentions, threads, or reactions.**
- **No CI workflow, `LICENSE` file, or automated browser/failover test suite in the repo.**
- **Next steps:** Fix the initial room list mismatch, add `after=<cursor>` reconnect catch-up, standardize `{ code, error }` on upload routes, add a GitHub Actions CI workflow (build + `pnpm test` + `eslint`), and add signed `GET` URLs for media.

## What I Learned

*TODO: Edit this section in your own words before publishing.*

Building RelayChat forced me to confront distributed state edge cases that do not show up on a single process. First, graceful container shutdowns emit `io server disconnect`, which silently disables Socket.IO's automatic reconnection unless the client explicitly calls `socket.connect()`. Second, refresh token rotation had to lock rows with `FOR UPDATE` inside a Postgres transaction so concurrent tabs or replay attacks cannot race past family revocation. Third, keeping presence accurate across crashed nodes required replacing simple connect/disconnect counters with Redis sorted-set TTL leases and heartbeats. Finally, writing `LPUSHX` instead of `LPUSH` on message writes prevented cold-cache inserts from turning a 1-message cache list into a truncated history page.

## License and Acknowledgements

- **License:** No root `LICENSE` file is present in this repository. [`server/package.json`](server/package.json) declares `ISC`.
- **Libraries and tools used:** Next.js, React, Tailwind CSS, `@base-ui/react`, `lucide-react`, Fastify, `@fastify/cookie`, `@fastify/cors`, `fastify-socket.io`, Socket.IO, `ioredis`, `pg`, `close-with-grace`, `dotenv`, Caddy, PostgreSQL, Redis, MinIO, TypeScript, `tsx`, and `node:test`.
- **Architecture reference:** Inspired by standard Redis Pub/Sub horizontal WebSocket scaling patterns (TODO: add tutorial link if you want to credit a specific guide).
