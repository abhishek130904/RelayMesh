import { randomUUID } from "crypto";
import fastify, { type FastifyInstance } from "fastify";
import fastifyCookie from "@fastify/cookie";
import fastifyCors from "@fastify/cors";
import fastifyIO from "fastify-socket.io";
import type { Pool } from "pg";
import type { Server } from "socket.io";
import type { AppConfig } from "./config/env.js";
import { createDbPool, initDatabaseSchema } from "./db/postgres.js";
import { createRedisClients, type RedisClients } from "./lib/redis.js";
import { ensureS3Bucket } from "./lib/s3-presign.js";
import { registerAuthRoutes } from "./routes/auth.routes.js";
import { registerChatRoutes } from "./routes/chat.routes.js";
import { registerHealthRoutes } from "./routes/health.routes.js";
import { registerUploadRoutes } from "./routes/upload.routes.js";
import { MessageService } from "./services/message.service.js";
import { PresenceService } from "./services/presence.service.js";
import { RateLimitService } from "./services/rate-limit.service.js";
import { RoomService } from "./services/room.service.js";
import { TokenService } from "./services/token.service.js";
import { UserService } from "./services/user.service.js";
import { registerSocketHandlers } from "./socket/handlers.js";
import { registerPubSubRelay } from "./socket/pubsub.js";

declare module "fastify" {
  interface FastifyInstance {
    io: Server;
  }
}

export interface ServerContext {
  app: FastifyInstance;
  redis: RedisClients;
  db: Pool;
  presence: PresenceService;
  users: UserService;
  tokens: TokenService;
}

export async function buildServer(config: AppConfig): Promise<ServerContext> {
  const app = fastify({
    trustProxy: true,
    logger: {
      level: process.env.LOG_LEVEL || "info",
      redact: [
        "req.headers.authorization",
        "req.headers.cookie",
        "body.password",
        "res.headers['set-cookie']",
      ],
    },
    genReqId: (req) => {
      const incoming = req.headers["x-request-id"];
      if (typeof incoming === "string" && incoming.trim()) {
        return incoming.trim().slice(0, 64);
      }
      return randomUUID();
    },
  });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Request-Id", request.id);
  });

  app.setErrorHandler((error, request, reply) => {
    const err = error as {
      validation?: unknown;
      statusCode?: number;
      code?: string;
      message?: string;
    };

    if (err.validation) {
      return reply.code(400).send({
        code: "VALIDATION_ERROR",
        error: "Invalid request payload. Please check your input fields.",
      });
    }

    const statusCode =
      typeof err.statusCode === "number" && err.statusCode >= 400
        ? err.statusCode
        : 500;

    if (statusCode >= 500) {
      request.log.error({ err: err.message, code: err.code }, "Unhandled error");
    }

    return reply.code(statusCode).send({
      code: err.code || (statusCode >= 500 ? "INTERNAL_ERROR" : "BAD_REQUEST"),
      error:
        statusCode >= 500
          ? "Internal server error."
          : err.message || "Request failed.",
    });
  });

  const db = createDbPool(config.databaseUrl);
  await initDatabaseSchema(db);

  if (config.s3) {
    await ensureS3Bucket(config.s3);
  }

  const redis = createRedisClients(config.redisUrl);
  const users = new UserService(db);
  const tokens = new TokenService(db);
  const presence = new PresenceService(redis.publisher, config.port);
  const rooms = new RoomService(redis.publisher, db);
  const messages = new MessageService(db, redis.publisher);
  const rateLimit = new RateLimitService(redis.publisher, app.log);

  await app.register(fastifyCookie);
  await app.register(fastifyCors, {
    origin: config.corsOrigins,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    exposedHeaders: ["X-Cache-Status", "X-Node-Port", "X-Latency-Ms", "X-Request-Id"],
  });
  await app.register(fastifyIO.default, {
    cors: {
      origin: config.corsOrigins,
      credentials: true,
    },
  });

  await rooms.ensureAndList();

  registerHealthRoutes(app, {
    port: config.port,
    db,
    redis: redis.publisher,
  });
  registerAuthRoutes(app, {
    users,
    tokens,
    rateLimit,
    jwtSecret: config.jwtSecret,
    cookie: config.cookie,
  });
  registerChatRoutes(app, {
    users,
    messages,
    jwtSecret: config.jwtSecret,
    port: config.port,
  });
  registerUploadRoutes(app, {
    s3: config.s3,
    rateLimit,
    jwtSecret: config.jwtSecret,
  });
  registerSocketHandlers({
    io: app.io,
    publisher: redis.publisher,
    presence,
    rooms,
    messages,
    rateLimit,
    s3: config.s3,
    port: config.port,
    jwtSecret: config.jwtSecret,
    logger: app.log,
  });
  registerPubSubRelay(redis.subscriber, app.io, config.port, app.log);

  return { app, redis, db, presence, users, tokens };
}
