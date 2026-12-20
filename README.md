# RelayChat

Horizontally scaled real-time messaging app built with **Next.js**, **Fastify**, **Socket.IO**, **Redis** (Pub/Sub, hot cache, sliding-window rate limiter), **PostgreSQL**, **MinIO/S3** presigned uploads, and **Caddy** load balancing across three Node.js server instances.

## Architecture

```mermaid
flowchart LR
  Client["Browser / Next.js UI"] -->|"HTTP + WebSocket (:80)"| Caddy["Caddy LB (ip_hash + /healthcheck)"]
  Caddy --> N1["chat-app-1 (:3001)"]
  Caddy --> N2["chat-app-2 (:4000)"]
  Caddy --> N3["chat-app-3 (:5000)"]

  N1 & N2 & N3 -->|"Pub/Sub, hot cache, rate limits"| Redis["Redis 7"]
  N1 & N2 & N3 -->|"Users, refresh tokens, rooms, messages, receipts"| Postgres["PostgreSQL 16"]
  N1 & N2 & N3 -.->|"SigV4 presigned PUT URLs"| MinIO["MinIO / S3"]
  Client -->|"Direct image PUT"| MinIO
```

Every server node is stateless with respect to session data and chat history:

- **Shared messages & rooms** are persisted in PostgreSQL with monotonic ULID primary keys (`idx_messages_conv_id` for cursor pagination) and unique `(sender_id, client_msg_id)` for idempotent sends.
- **Hot reads** check a Redis list cache (`chat:cache:msgs:<conversationKey>`, newest 50 messages) before falling back to Postgres.
- **Cross-node delivery** publishes events over Redis Pub/Sub channels so users connected to `:3001`, `:4000`, and `:5000` receive room messages, DMs, typing indicators, presence updates, and read receipts in real time.
- **Uploads** issue short-lived SigV4 presigned PUT URLs scoped to `uploads/<userId>/<ulid>.<ext>` so images upload directly to object storage.

## Auth Flow

```mermaid
sequenceDiagram
  participant UI as Next.js UI (in-memory access token)
  participant API as Fastify Node
  participant DB as PostgreSQL
  participant R as Redis

  UI->>API: POST /auth/login (username, password)
  API->>R: Sliding-window IP & lockout check
  API->>DB: Load user + scrypt hash
  API->>API: crypto.scrypt + timingSafeEqual
  API->>DB: Store SHA-256(refreshToken) with family_id
  API-->>UI: 200 { accessToken (15m HS256 JWT), user } + Set-Cookie (httpOnly refresh)

  UI->>API: Socket.IO connect (auth: { token: accessToken })
  API->>API: io.use verifies HS256 JWT (userId + username)

  Note over UI,API: Access token expires or 401 returned
  UI->>API: POST /auth/refresh (httpOnly cookie)
  API->>DB: Rotate refresh token inside transaction (FOR UPDATE)
  alt Previously revoked token reused
    API->>DB: Revoke entire family_id
    API-->>UI: 401 TOKEN_REUSED
  else Valid active token
    API-->>UI: 200 new accessToken + rotated refresh cookie
  end
```

Key security choices:

- Passwords use Node's built-in `crypto.scrypt` (`N=32768, r=8, p=2`) with a random 16-byte per-user salt, encoded as `scrypt$N$r$p$salt$hash`, and compared via `crypto.timingSafeEqual`.
- Access tokens are 15-minute HS256 JWTs carrying `{ userId, username }` only and live strictly in JS memory (never `localStorage` or `sessionStorage`).
- Refresh tokens are 256-bit random values stored only as SHA-256 hashes in Postgres and sent in `httpOnly` cookies (`SameSite` / `Secure` / `Domain` configurable via env).
- Failed logins trigger a temporary account lockout (`429` + `Retry-After`) after repeated wrong passwords.
- Guest accounts expire automatically after 24 hours via an hourly cleanup timer.

## Features

- Real-time rooms (`#general`, `#random`, `#dev`, plus custom rooms) and 1-to-1 direct messages.
- Find People dialog (`Ctrl/Cmd+K`) excluding guest and test accounts.
- Sent, delivered, and read receipts; typing indicators; presence status.
- Upward infinite scroll with ULID cursor pagination and Redis read-through cache.
- Image attachments (attach or paste) with presigned uploads and modal lightbox.
- Settings dialog (display name, light/dark/system theme, sign out of all devices).
- Optional `</> Architecture` developer panel (off by default) showing active node, transport, health, per-node message counts, node switcher, and Redis/Postgres/cache timings.
- Live cluster health page at [`/status`](http://localhost:3000/status).

## Running Locally

### 1. Clean clone with Docker Compose

Requires Docker Desktop (or Docker Engine with Compose). No external cloud accounts are required — Compose starts PostgreSQL, Redis, MinIO, three app nodes, and Caddy locally.

```bash
cp server/.env.example server/.env
cp ui/.env.example ui/.env.local
```

Edit `server/.env` and set a strong random `JWT_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Start the backend cluster:

```bash
cd server
docker compose up -d --build
```

Verify the load balancer and all nodes:

```bash
curl http://localhost/healthcheck?deep=1
```

Start the Next.js frontend:

```bash
cd ui
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

> To point Docker at managed Redis/PostgreSQL instead of the local containers, set `CLOUD_REDIS_URL` and/or `CLOUD_DATABASE_URL` in `server/.env`.

### 2. Running the API directly on your host

Keep `postgres`, `redis`, and `minio` running via Docker, then run:

```bash
cd server
pnpm install
pnpm dev
```

## Tests

Unit tests use Node's built-in test runner (`node --test` via `tsx`) and cover `scrypt` password hashing, JWT verification, refresh token rotation and family reuse revocation, sliding-window rate limiting and login lockout, message idempotency, ULID cursor pagination, DM receipt scoping, and upload/attachment authorization.

```bash
cd server
pnpm test
pnpm build
```

UI checks:

```bash
cd ui
pnpm exec tsc --noEmit
pnpm lint
pnpm build
```

## Load Testing

With the Docker stack running behind Caddy (`http://127.0.0.1`), run:

```bash
cd server
pnpm loadtest
```

Override the target URL with `LOADTEST_URL=https://your-api.example.com pnpm loadtest`.

### Benchmarks (fill in from your own runs)

| Scenario | Concurrency | Total Requests | QPS | p50 (ms) | p95 (ms) | p99 (ms) | Failed | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /healthcheck` (Caddy, 3 nodes) | | | | | | | | |
| `GET /conversations/room/general/messages` (warm Redis cache) | | | | | | | | |
| Single-node comparison (`:3001`) | | | | | | | | |

## Trade-offs & What I Would Change at Scale

- **Single Redis instance:** Simple and fast locally, but a single point of failure in production. At scale I would move to managed Redis Cluster / Sentinel and separate Pub/Sub from the hot cache and rate-limiter keyspaces.
- **Sticky load balancing (`ip_hash`):** Works well for Engine.IO polling fallback, but NAT users can skew traffic onto one node. Enforcing WebSocket-only transport with least-connections balancing (or an L4 balancer) distributes connections more evenly.
- **Room broadcasts via Pub/Sub:** Redis Pub/Sub is fire-and-forget and fans out every event to every node. For higher durability, replay, and massive rooms I would evaluate Redis Streams or Kafka partitioned by conversation key.
- **Postgres single primary:** Handles moderate chat traffic easily, especially with Redis read-through caching. At higher write/history scale I would add read replicas, time/conversation partitioning on `messages`, and archive cold history to object storage.
- **HS256 shared JWT secret:** Fast and straightforward for 3 nodes sharing an env var. For multi-team or third-party verification I would switch to RS256/EdDSA with rotating `kid` keys and a JWKS endpoint.
- **In-process cleanup timers:** Each node currently schedules hourly guest/token cleanup. In a larger cluster I would move cleanup to a dedicated cron worker or advisory-locked job.
