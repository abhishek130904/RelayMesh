import type { Redis } from "ioredis";
import type { AuthUser } from "../lib/auth.js";

const PRESENCE_LEASES_KEY = "chat:presence:leases";
const PRESENCE_META_KEY = "chat:presence:meta";

export const SOCKET_LEASE_TTL_MS = 45_000;
export const HEARTBEAT_INTERVAL_MS = 20_000;

interface SocketMeta extends AuthUser {
  port: number;
}

export interface OnlineUser {
  userId: string;
  username: string;
  socketsCount: number;
  ports: number[];
}

export interface PresenceSnapshot {
  users: OnlineUser[];
  totalUsers: number;
  totalSockets: number;
}

/** Tracks connected users across server instances using Redis ZSET TTL leases. */
export class PresenceService {
  private readonly localSockets = new Set<string>();

  constructor(
    private readonly redis: Redis,
    private readonly port: number
  ) {}

  async addSocket(socketId: string, user: AuthUser): Promise<PresenceSnapshot> {
    this.localSockets.add(socketId);

    const expiresAt = Date.now() + SOCKET_LEASE_TTL_MS;
    const meta: SocketMeta = {
      userId: user.userId,
      username: user.username,
      port: this.port,
    };

    await this.redis
      .pipeline()
      .zadd(PRESENCE_LEASES_KEY, expiresAt, socketId)
      .hset(PRESENCE_META_KEY, socketId, JSON.stringify(meta))
      .exec();

    return this.getSnapshot();
  }

  async removeSocket(socketId: string): Promise<PresenceSnapshot> {
    this.localSockets.delete(socketId);

    await this.redis
      .pipeline()
      .zrem(PRESENCE_LEASES_KEY, socketId)
      .hdel(PRESENCE_META_KEY, socketId)
      .exec();

    return this.getSnapshot();
  }

  async refreshAndPrune(): Promise<{
    expiredCount: number;
    snapshot: PresenceSnapshot | null;
  }> {
    if (this.localSockets.size === 0) {
      return { expiredCount: 0, snapshot: null };
    }

    const now = Date.now();
    const expiresAt = now + SOCKET_LEASE_TTL_MS;

    const args: (string | number)[] = [];
    for (const socketId of this.localSockets) {
      args.push(expiresAt, socketId);
    }
    await this.redis.zadd(PRESENCE_LEASES_KEY, ...args);

    const expiredCount = await this.pruneExpired(now);
    if (expiredCount === 0) {
      return { expiredCount: 0, snapshot: null };
    }

    return { expiredCount, snapshot: await this.getSnapshot() };
  }

  async removeAllLocalSockets(): Promise<PresenceSnapshot | null> {
    if (this.localSockets.size === 0) {
      return null;
    }

    const ids = Array.from(this.localSockets);
    this.localSockets.clear();

    await this.redis
      .pipeline()
      .zrem(PRESENCE_LEASES_KEY, ...ids)
      .hdel(PRESENCE_META_KEY, ...ids)
      .exec();

    return this.getSnapshot();
  }

  async getSnapshot(): Promise<PresenceSnapshot> {
    await this.pruneExpired(Date.now());

    const activeIds = await this.redis.zrange(PRESENCE_LEASES_KEY, 0, -1);
    if (activeIds.length === 0) {
      return { users: [], totalUsers: 0, totalSockets: 0 };
    }

    const rawValues = await this.redis.hmget(PRESENCE_META_KEY, ...activeIds);
    const byUser = new Map<
      string,
      { username: string; socketsCount: number; ports: Set<number> }
    >();
    let totalSockets = 0;

    for (const raw of rawValues) {
      if (!raw) {
        continue;
      }

      try {
        const parsed = JSON.parse(raw) as Partial<SocketMeta>;
        if (!parsed.userId || !parsed.username) {
          continue;
        }

        totalSockets++;
        const existing = byUser.get(parsed.userId);
        if (existing) {
          existing.socketsCount++;
          existing.username = parsed.username;
          if (typeof parsed.port === "number" && parsed.port > 0) {
            existing.ports.add(parsed.port);
          }
        } else {
          const ports = new Set<number>();
          if (typeof parsed.port === "number" && parsed.port > 0) {
            ports.add(parsed.port);
          }
          byUser.set(parsed.userId, {
            username: parsed.username,
            socketsCount: 1,
            ports,
          });
        }
      } catch {
        // Ignore malformed metadata entry
      }
    }

    const users: OnlineUser[] = Array.from(byUser.entries())
      .map(([userId, data]) => ({
        userId,
        username: data.username,
        socketsCount: data.socketsCount,
        ports: Array.from(data.ports).sort((a, b) => a - b),
      }))
      .sort((a, b) => a.username.localeCompare(b.username));

    return {
      users,
      totalUsers: users.length,
      totalSockets,
    };
  }

  private async pruneExpired(now: number): Promise<number> {
    const expiredIds = await this.redis.zrangebyscore(
      PRESENCE_LEASES_KEY,
      "-inf",
      now
    );

    if (expiredIds.length === 0) {
      return 0;
    }

    await this.redis
      .pipeline()
      .zrem(PRESENCE_LEASES_KEY, ...expiredIds)
      .hdel(PRESENCE_META_KEY, ...expiredIds)
      .exec();

    return expiredIds.length;
  }
}
