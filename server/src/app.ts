import fastify, { type FastifyInstance } from "fastify";
import fastifyCors from "@fastify/cors";
import fastifyIO from "fastify-socket.io";
import type { Server } from "socket.io";
import type { AppConfig } from "./config/env.js";
import { createRedisClients, type RedisClients } from "./lib/redis.js";
import { registerAuthRoutes } from "./routes/auth.routes.js";
import { registerHealthRoutes } from "./routes/health.routes.js";
import { PresenceService } from "./services/presence.service.js";
import { RoomService } from "./services/room.service.js";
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
  presence: PresenceService;
}

/** Builds and wires the Fastify server, Redis services, routes, and Socket.IO handlers. */
export async function buildServer(config: AppConfig): Promise<ServerContext> {
  const app = fastify();
  const redis = createRedisClients(config.redisUrl);
  const presence = new PresenceService(redis.publisher, config.port);
  const rooms = new RoomService(redis.publisher);

  await app.register(fastifyCors, { origin: config.corsOrigin });
  await app.register(fastifyIO.default, {
    cors: { origin: config.corsOrigin },
  });

  await rooms.ensureAndList();

  registerHealthRoutes(app, config.port);
  registerAuthRoutes(app, config.jwtSecret);
  registerSocketHandlers({
    io: app.io,
    publisher: redis.publisher,
    presence,
    rooms,
    port: config.port,
    jwtSecret: config.jwtSecret,
  });
  registerPubSubRelay(redis.subscriber, app.io, config.port);

  return { app, redis, presence };
}
