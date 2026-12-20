import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import type { Pool } from "pg";

const REDIS_PING_CACHE_MS = 30_000;

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), ms)
    ),
  ]);
}

/** Registers dependency-aware healthcheck endpoint verifying Postgres and Redis connectivity. */
export function registerHealthRoutes(
  app: FastifyInstance,
  deps: { port: number; db: Pool; redis: Redis }
): void {
  const { port, db, redis } = deps;
  let lastPingAt = 0;
  let lastPingOk = true;

  app.get("/healthcheck", async (request, reply) => {
    const query = request.query as { deep?: string } | undefined;
    const forcePing = query?.deep === "1";
    const now = Date.now();

    const dbCheck = withTimeout(db.query("SELECT 1"), 2000);

    let redisOk = redis.status === "ready" && lastPingOk;
    if (forcePing || now - lastPingAt >= REDIS_PING_CACHE_MS) {
      try {
        const pong = await withTimeout(redis.ping(), 2000);
        lastPingOk = pong === "PONG";
        lastPingAt = now;
        redisOk = lastPingOk;
      } catch {
        lastPingOk = false;
        lastPingAt = now;
        redisOk = false;
      }
    }

    let postgresOk = false;
    try {
      await dbCheck;
      postgresOk = true;
    } catch {
      postgresOk = false;
    }

    const healthy = postgresOk && redisOk;

    return reply.code(healthy ? 200 : 503).send({
      status: healthy ? "ok" : "degraded",
      port,
      dependencies: {
        postgres: postgresOk ? "ok" : "error",
        redis: redisOk ? "ok" : "error",
      },
    });
  });
}
