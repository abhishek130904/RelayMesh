import type { Redis } from "ioredis";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)

if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryAfter = window
  if oldest[2] then
    retryAfter = math.max(1, (tonumber(oldest[2]) + window) - now)
  end
  return {0, 0, retryAfter}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, limit - count - 1, 0}
`;

export interface LoggerLike {
  error: (obj: Record<string, unknown>, msg: string) => void;
}

export class RateLimitService {
  private seq = 0;

  constructor(
    private readonly redis: Redis,
    private readonly logger?: LoggerLike
  ) {}

  async consume(
    key: string,
    limit: number,
    windowMs: number
  ): Promise<RateLimitResult> {
    const now = Date.now();
    this.seq = (this.seq + 1) % 1_000_000;
    const member = `${now}:${this.seq}:${Math.random().toString(36).slice(2, 8)}`;

    try {
      const res = (await this.redis.eval(
        SLIDING_WINDOW_LUA,
        1,
        `rl:${key}`,
        now,
        windowMs,
        limit,
        member
      )) as [number, number, number];

      return {
        allowed: res[0] === 1,
        remaining: Number(res[1] ?? 0),
        retryAfterMs: Number(res[2] ?? 0),
      };
    } catch (err) {
      this.logger?.error(
        { err: err instanceof Error ? err.message : "unknown" },
        "Rate limiter Redis error"
      );
      return { allowed: true, remaining: limit, retryAfterMs: 0 };
    }
  }

  async checkLock(key: string): Promise<RateLimitResult> {
    try {
      const ttl = await this.redis.pttl(`lock:${key}`);
      if (ttl > 0) {
        return { allowed: false, remaining: 0, retryAfterMs: ttl };
      }
      return { allowed: true, remaining: 1, retryAfterMs: 0 };
    } catch {
      return { allowed: true, remaining: 1, retryAfterMs: 0 };
    }
  }

  async recordFailedAttempt(
    key: string,
    maxFailures: number,
    windowMs: number
  ): Promise<RateLimitResult> {
    const result = await this.consume(key, maxFailures, windowMs);
    if (!result.allowed) {
      try {
        await this.redis.set(`lock:${key}`, "1", "PX", windowMs);
      } catch {
        // Ignore transient lock write error
      }
      return { allowed: false, remaining: 0, retryAfterMs: windowMs };
    }
    return result;
  }

  async reset(key: string): Promise<void> {
    try {
      await this.redis.del(`rl:${key}`, `lock:${key}`);
    } catch {
      // Ignore transient cleanup error
    }
  }
}
