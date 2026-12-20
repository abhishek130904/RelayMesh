import fastify, { type FastifyInstance } from "fastify";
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
}

/** Builds and wires Fastify, Postgres, Redis, S3 storage, rate limiter, routes, and Socket.IO handlers. */
export async function buildServer(config: AppConfig): Promise<ServerContext> {
  const app = fastify({ trustProxy: true });
  const db = createDbPool(config.databaseUrl);
  await initDatabaseSchema(db);

  if (config.s3) {
    await ensureS3Bucket(config.s3);
  }

  const redis = createRedisClients(config.redisUrl);
  const users = new UserService(db);
  const presence = new PresenceService(redis.publisher, config.port);
  const rooms = new RoomService(redis.publisher, db);
  const messages = new MessageService(db, redis.publisher);
  const rateLimit = new RateLimitService(redis.publisher);

  await app.register(fastifyCors, { origin: config.corsOrigins });
  await app.register(fastifyIO.default, {
    cors: { origin: config.corsOrigins },
  });

  await rooms.ensureAndList();

  registerHealthRoutes(app, {
    port: config.port,
    db,
    redis: redis.publisher,
  });
  registerAuthRoutes(app, {
    users,
    rateLimit,
    jwtSecret: config.jwtSecret,
  });
  registerChatRoutes(app, { users, messages, jwtSecret: config.jwtSecret });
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
  });
  registerPubSubRelay(redis.subscriber, app.io, config.port);

  return { app, redis, db, presence };
}
