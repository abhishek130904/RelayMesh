import type { FastifyInstance } from "fastify";
import { RATE_LIMITS } from "../config/env.js";
import { signAuthToken, verifyAuthToken } from "../lib/auth.js";
import type { RateLimitService } from "../services/rate-limit.service.js";
import type { UserService } from "../services/user.service.js";

/** Registers session creation (IP rate-limited) and verification HTTP routes. */
export function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    users: UserService;
    rateLimit: RateLimitService;
    jwtSecret: string;
  }
): void {
  const { users, rateLimit, jwtSecret } = deps;

  app.post("/auth/session", async (request, reply) => {
    const limitResult = await rateLimit.consume(
      `auth:${request.ip}`,
      RATE_LIMITS.AUTH_LIMIT,
      RATE_LIMITS.AUTH_WINDOW_MS
    );

    if (!limitResult.allowed) {
      const retrySeconds = Math.ceil(limitResult.retryAfterMs / 1000);
      return reply
        .code(429)
        .header("Retry-After", String(retrySeconds))
        .send({
          error: `Too many sign-in attempts. Try again in ${retrySeconds}s.`,
          retryAfterMs: limitResult.retryAfterMs,
        });
    }

    const body = (request.body ?? {}) as { username?: unknown };
    const user = await users.findOrCreate(body.username);

    if (!user) {
      return reply.code(400).send({
        error: "Username must be between 2 and 24 characters.",
      });
    }

    return {
      token: signAuthToken(user, jwtSecret),
      user,
    };
  });

  app.get("/auth/session", async (request, reply) => {
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7)
      : undefined;
    const user = verifyAuthToken(token, jwtSecret);

    if (!user) {
      return reply.code(401).send({ error: "Unauthorized" });
    }

    return { user };
  });
}
