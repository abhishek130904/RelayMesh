import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Redis } from "ioredis";
import { RateLimitService } from "../src/services/rate-limit.service.js";

function createFakeRedis() {
  const zsets = new Map<string, Array<{ score: number; member: string }>>();
  const strings = new Map<string, { value: string; expiresAt: number }>();

  const redis = {
    async eval(
      _script: string,
      _numKeys: number,
      key: string,
      nowRaw: number,
      windowRaw: number,
      limitRaw: number,
      member: string
    ) {
      const now = Number(nowRaw);
      const windowMs = Number(windowRaw);
      const limit = Number(limitRaw);
      const list = (zsets.get(key) ?? []).filter(
        (entry) => entry.score > now - windowMs
      );

      if (list.length >= limit) {
        const oldest = list.sort((a, b) => a.score - b.score)[0];
        const retryAfter = oldest
          ? Math.max(1, oldest.score + windowMs - now)
          : windowMs;
        zsets.set(key, list);
        return [0, 0, retryAfter];
      }

      list.push({ score: now, member });
      zsets.set(key, list);
      return [1, limit - list.length, 0];
    },
    async set(key: string, value: string, _mode: string, ttlMs: number) {
      strings.set(key, { value, expiresAt: Date.now() + ttlMs });
      return "OK";
    },
    async pttl(key: string) {
      const entry = strings.get(key);
      if (!entry) return -2;
      const remaining = entry.expiresAt - Date.now();
      if (remaining <= 0) {
        strings.delete(key);
        return -2;
      }
      return remaining;
    },
    async del(...keys: string[]) {
      for (const k of keys) {
        zsets.delete(k);
        strings.delete(k);
      }
      return keys.length;
    },
  } as unknown as Redis;

  return redis;
}

describe("RateLimitService", () => {
  it("enforces sliding window limit and returns retryAfterMs", async () => {
    const limiter = new RateLimitService(createFakeRedis());

    assert.equal((await limiter.consume("ip:1", 3, 5000)).allowed, true);
    assert.equal((await limiter.consume("ip:1", 3, 5000)).allowed, true);
    assert.equal((await limiter.consume("ip:1", 3, 5000)).allowed, true);

    const blocked = await limiter.consume("ip:1", 3, 5000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);
    assert.ok(blocked.retryAfterMs > 0);
  });

  it("locks account on 6th failed login attempt and clears on reset", async () => {
    const limiter = new RateLimitService(createFakeRedis());
    const key = "login:fail:alice";

    for (let i = 1; i <= 5; i++) {
      const res = await limiter.recordFailedAttempt(key, 5, 60_000);
      assert.equal(res.allowed, true, `attempt ${i} should record`);
    }

    const sixth = await limiter.recordFailedAttempt(key, 5, 60_000);
    assert.equal(sixth.allowed, false);
    assert.ok(sixth.retryAfterMs > 0);

    const lock = await limiter.checkLock(key);
    assert.equal(lock.allowed, false);
    assert.ok(lock.retryAfterMs > 0);

    await limiter.reset(key);
    assert.equal((await limiter.checkLock(key)).allowed, true);
  });
});
