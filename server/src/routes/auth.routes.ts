import type { FastifyInstance, FastifyReply } from "fastify";
import {
  RATE_LIMITS,
  TOKEN_CONFIG,
  type CookieConfig,
} from "../config/env.js";
import {
  extractBearerToken,
  signAuthToken,
  verifyAuthToken,
} from "../lib/auth.js";
import { verifyDummyPassword, verifyPassword } from "../lib/password.js";
import {
  loginSchema,
  registerSchema,
  updateProfileSchema,
} from "../schemas/auth.schema.js";
import type { RateLimitService } from "../services/rate-limit.service.js";
import type { TokenService } from "../services/token.service.js";
import type { UserService } from "../services/user.service.js";

function setRefreshCookie(
  reply: FastifyReply,
  rawToken: string,
  expiresAt: Date,
  cookie: CookieConfig
): void {
  const maxAgeSeconds = Math.max(
    0,
    Math.floor((expiresAt.getTime() - Date.now()) / 1000)
  );
  reply.setCookie(TOKEN_CONFIG.REFRESH_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: cookie.secure,
    sameSite: cookie.sameSite,
    ...(cookie.domain ? { domain: cookie.domain } : {}),
    path: "/auth",
    maxAge: maxAgeSeconds,
    expires: expiresAt,
  });
}

function clearRefreshCookie(reply: FastifyReply, cookie: CookieConfig): void {
  reply.clearCookie(TOKEN_CONFIG.REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: cookie.secure,
    sameSite: cookie.sameSite,
    ...(cookie.domain ? { domain: cookie.domain } : {}),
    path: "/auth",
  });
}

function sendRateLimited(
  reply: FastifyReply,
  retryAfterMs: number,
  message?: string
) {
  const retrySeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return reply
    .code(429)
    .header("Retry-After", String(retrySeconds))
    .send({
      code: "RATE_LIMITED",
      error: message ?? `Too many attempts. Try again in ${retrySeconds}s.`,
      retryAfterMs,
    });
}

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    users: UserService;
    tokens: TokenService;
    rateLimit: RateLimitService;
    jwtSecret: string;
    cookie: CookieConfig;
  }
): void {
  const { users, tokens, rateLimit, jwtSecret, cookie } = deps;

  app.post(
    "/auth/register",
    { schema: registerSchema },
    async (request, reply) => {
      const body = request.body as {
        username: string;
        password: string;
        email?: string;
      };
      const usernameKey = body.username.trim().toLowerCase();

      const ipCheck = await rateLimit.consume(
        `reg:ip:${request.ip}`,
        RATE_LIMITS.REGISTER_IP_LIMIT,
        RATE_LIMITS.REGISTER_IP_WINDOW_MS
      );
      if (!ipCheck.allowed) {
        return sendRateLimited(reply, ipCheck.retryAfterMs);
      }

      const userCheck = await rateLimit.consume(
        `reg:user:${usernameKey}`,
        RATE_LIMITS.REGISTER_USER_LIMIT,
        RATE_LIMITS.REGISTER_USER_WINDOW_MS
      );
      if (!userCheck.allowed) {
        return sendRateLimited(reply, userCheck.retryAfterMs);
      }

      const result = await users.register(body);
      if (!result.ok) {
        return reply.code(409).send({
          code: result.code,
          error: result.message,
        });
      }

      const refresh = await tokens.issueToken({
        userId: result.user.userId,
        userAgent: request.headers["user-agent"],
        ip: request.ip,
      });

      setRefreshCookie(reply, refresh.rawToken, refresh.expiresAt, cookie);

      const accessToken = signAuthToken(
        { userId: result.user.userId, username: result.user.username },
        jwtSecret
      );

      return reply.code(201).send({
        accessToken,
        expiresIn: TOKEN_CONFIG.ACCESS_TTL_SECONDS,
        user: result.user,
      });
    }
  );

  app.post("/auth/login", { schema: loginSchema }, async (request, reply) => {
    const body = request.body as { username: string; password: string };
    const identifierKey = body.username.trim().toLowerCase();
    const failKey = `login:fail:${identifierKey}`;

    const ipCheck = await rateLimit.consume(
      `login:ip:${request.ip}`,
      RATE_LIMITS.LOGIN_IP_LIMIT,
      RATE_LIMITS.LOGIN_IP_WINDOW_MS
    );
    if (!ipCheck.allowed) {
      return sendRateLimited(reply, ipCheck.retryAfterMs);
    }

    const lockCheck = await rateLimit.checkLock(failKey);
    if (!lockCheck.allowed) {
      return sendRateLimited(
        reply,
        lockCheck.retryAfterMs,
        `Too many failed login attempts. Account temporarily locked for ${Math.max(1, Math.ceil(lockCheck.retryAfterMs / 1000))}s.`
      );
    }

    const record = await users.findForLogin(body.username);
    let valid = false;

    if (!record || !record.passwordHash || record.user.isGuest) {
      await verifyDummyPassword(body.password);
    } else {
      valid = await verifyPassword(body.password, record.passwordHash);
    }

    if (!valid || !record) {
      const failCheck = await rateLimit.recordFailedAttempt(
        failKey,
        RATE_LIMITS.LOGIN_FAIL_MAX,
        RATE_LIMITS.LOGIN_LOCKOUT_MS
      );
      if (!failCheck.allowed) {
        return sendRateLimited(
          reply,
          failCheck.retryAfterMs,
          `Too many failed login attempts. Try again in ${Math.max(1, Math.ceil(failCheck.retryAfterMs / 1000))}s.`
        );
      }

      return reply.code(401).send({
        code: "INVALID_CREDENTIALS",
        error: "Invalid username or password.",
      });
    }

    await rateLimit.reset(failKey);
    await users.touchLastLogin(record.user.userId);

    const refresh = await tokens.issueToken({
      userId: record.user.userId,
      userAgent: request.headers["user-agent"],
      ip: request.ip,
    });

    setRefreshCookie(reply, refresh.rawToken, refresh.expiresAt, cookie);

    const accessToken = signAuthToken(
      { userId: record.user.userId, username: record.user.username },
      jwtSecret
    );

    return {
      accessToken,
      expiresIn: TOKEN_CONFIG.ACCESS_TTL_SECONDS,
      user: record.user,
    };
  });

  app.post("/auth/refresh", async (request, reply) => {
    const ipCheck = await rateLimit.consume(
      `refresh:ip:${request.ip}`,
      RATE_LIMITS.REFRESH_IP_LIMIT,
      RATE_LIMITS.REFRESH_IP_WINDOW_MS
    );
    if (!ipCheck.allowed) {
      return sendRateLimited(reply, ipCheck.retryAfterMs);
    }

    const rawToken = request.cookies[TOKEN_CONFIG.REFRESH_COOKIE_NAME];
    if (!rawToken) {
      return reply.code(401).send({
        code: "MISSING_REFRESH_TOKEN",
        error: "Authentication required.",
      });
    }

    const rotated = await tokens.rotateToken({
      rawToken,
      userAgent: request.headers["user-agent"],
      ip: request.ip,
    });

    if (!rotated.ok) {
      clearRefreshCookie(reply, cookie);
      if (rotated.reason === "reused") {
        request.log.warn(
          { familyId: rotated.familyId },
          "Refresh token reuse detected; revoked session family"
        );
        return reply.code(401).send({
          code: "TOKEN_REUSED",
          error: "Session revoked for security. Please sign in again.",
        });
      }
      return reply.code(401).send({
        code: "INVALID_REFRESH_TOKEN",
        error: "Session expired. Please sign in again.",
      });
    }

    const user = await users.findById(rotated.userId);
    if (!user) {
      await tokens.revokeAllForUser(rotated.userId);
      clearRefreshCookie(reply, cookie);
      return reply.code(401).send({
        code: "USER_NOT_FOUND",
        error: "Session expired. Please sign in again.",
      });
    }

    setRefreshCookie(
      reply,
      rotated.token.rawToken,
      rotated.token.expiresAt,
      cookie
    );

    const accessToken = signAuthToken(
      { userId: user.userId, username: user.username },
      jwtSecret
    );

    return {
      accessToken,
      expiresIn: TOKEN_CONFIG.ACCESS_TTL_SECONDS,
      user,
    };
  });

  app.post("/auth/logout", async (request, reply) => {
    const rawToken = request.cookies[TOKEN_CONFIG.REFRESH_COOKIE_NAME];
    if (rawToken) {
      await tokens.revokeByRawToken(rawToken);
    }
    clearRefreshCookie(reply, cookie);
    return { ok: true };
  });

  app.post("/auth/logout-all", async (request, reply) => {
    const token = extractBearerToken(request.headers.authorization);
    const authUser = verifyAuthToken(token, jwtSecret);
    if (!authUser) {
      return reply.code(401).send({
        code: "UNAUTHORIZED",
        error: "Authentication required.",
      });
    }

    await tokens.revokeAllForUser(authUser.userId);
    clearRefreshCookie(reply, cookie);
    return { ok: true };
  });

  app.post("/auth/guest", async (request, reply) => {
    const ipCheck = await rateLimit.consume(
      `guest:ip:${request.ip}`,
      RATE_LIMITS.GUEST_IP_LIMIT,
      RATE_LIMITS.GUEST_IP_WINDOW_MS
    );
    if (!ipCheck.allowed) {
      return sendRateLimited(reply, ipCheck.retryAfterMs);
    }

    const user = await users.createGuest();
    const refresh = await tokens.issueToken({
      userId: user.userId,
      ttlMs: TOKEN_CONFIG.GUEST_TTL_MS,
      userAgent: request.headers["user-agent"],
      ip: request.ip,
    });

    setRefreshCookie(reply, refresh.rawToken, refresh.expiresAt, cookie);

    const accessToken = signAuthToken(
      { userId: user.userId, username: user.username },
      jwtSecret
    );

    return reply.code(201).send({
      accessToken,
      expiresIn: TOKEN_CONFIG.ACCESS_TTL_SECONDS,
      user,
    });
  });

  app.get("/auth/me", async (request, reply) => {
    const token = extractBearerToken(request.headers.authorization);
    const authUser = verifyAuthToken(token, jwtSecret);
    if (!authUser) {
      return reply.code(401).send({
        code: "UNAUTHORIZED",
        error: "Authentication required.",
      });
    }

    const user = await users.findById(authUser.userId);
    if (!user) {
      return reply.code(401).send({
        code: "UNAUTHORIZED",
        error: "Session expired.",
      });
    }

    return { user };
  });

  app.patch(
    "/auth/me",
    { schema: updateProfileSchema },
    async (request, reply) => {
      const token = extractBearerToken(request.headers.authorization);
      const authUser = verifyAuthToken(token, jwtSecret);
      if (!authUser) {
        return reply.code(401).send({
          code: "UNAUTHORIZED",
          error: "Authentication required.",
        });
      }

      const body = request.body as { displayName: string };
      const trimmed = body.displayName.trim().replace(/\s+/g, " ");
      if (trimmed.length < 2 || trimmed.length > 32) {
        return reply.code(400).send({
          code: "VALIDATION_ERROR",
          error: "Display name must be between 2 and 32 characters.",
        });
      }

      const updated = await users.updateDisplayName(authUser.userId, trimmed);
      if (!updated) {
        return reply.code(404).send({
          code: "NOT_FOUND",
          error: "User not found.",
        });
      }

      return { user: updated };
    }
  );
}
