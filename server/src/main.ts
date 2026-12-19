import { randomUUID } from "crypto";
import dotenv from "dotenv";
import fastify from "fastify";
import fastifyCors from "@fastify/cors";
import fastifyIO from "fastify-socket.io";
import { Redis } from "ioredis";
import closeWithGrace from "close-with-grace";
import type { Server, Socket } from "socket.io";
import {
  createSession,
  verifyAuthToken,
  type AuthUser,
} from "./auth.js";
import {
  HEARTBEAT_INTERVAL_MS,
  PresenceTracker,
  type PresenceSnapshot,
} from "./presence.js";

declare module "fastify" {
  interface FastifyInstance {
    io: Server;
  }
}

dotenv.config();

const PORT = parseInt(process.env.PORT || "3001", 10);
const HOST = process.env.HOST || "0.0.0.0";
const CORS_ORIGIN = process.env.CORS_ORIGIN || "http://localhost:3000";
const UPSTASH_REDIS_REST_URL = process.env.UPSTASH_REDIS_REST_URL;
const JWT_SECRET =
  process.env.JWT_SECRET || "dev-local-jwt-secret-change-in-prod";

const PRESENCE_UPDATED_CHANNEL = "chat:presence-updated";
const NEW_MESSAGE_CHANNEL = "chat:new-message";
const MAX_MESSAGE_LENGTH = 2000;

if (!UPSTASH_REDIS_REST_URL) {
  console.error("missing UPSTASH_REDIS_REST_URL");
  process.exit(1);
}

if (!process.env.JWT_SECRET) {
  console.warn("JWT_SECRET not set; using development fallback secret");
}

const publisher = new Redis(UPSTASH_REDIS_REST_URL);
const subscriber = new Redis(UPSTASH_REDIS_REST_URL);

publisher.on("error", (err: Error) => {
  console.error("Redis publisher error:", err.message);
});

subscriber.on("error", (err: Error) => {
  console.error("Redis subscriber error:", err.message);
});

const presence = new PresenceTracker(publisher, PORT);

interface PublishedMessage {
  id: string;
  message: string;
  userId: string;
  username: string;
  createdAt: string;
}

async function publishPresence(snapshot: PresenceSnapshot): Promise<void> {
  await publisher.publish(PRESENCE_UPDATED_CHANNEL, JSON.stringify(snapshot));
}

async function buildServer() {
  const app = fastify();

  await app.register(fastifyCors, {
    origin: CORS_ORIGIN,
  });

  await app.register(fastifyIO.default, {
    cors: {
      origin: CORS_ORIGIN,
    },
  });

  app.post("/auth/session", async (request, reply) => {
    const body = (request.body ?? {}) as { username?: unknown };
    const session = createSession(body.username, JWT_SECRET);

    if (!session) {
      return reply.code(400).send({
        error: "Username must be between 2 and 24 characters.",
      });
    }

    return session;
  });

  app.get("/auth/session", async (request, reply) => {
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7)
      : undefined;
    const user = verifyAuthToken(token, JWT_SECRET);

    if (!user) {
      return reply.code(401).send({ error: "Unauthorized" });
    }

    return { user };
  });

  app.io.use((socket, next) => {
    const handshakeAuth = socket.handshake.auth as { token?: unknown } | undefined;
    const authHeader = socket.handshake.headers.authorization;
    const bearerToken =
      typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice(7)
        : undefined;
    const token = handshakeAuth?.token ?? bearerToken;

    const user = verifyAuthToken(token, JWT_SECRET);
    if (!user) {
      return next(new Error("Unauthorized: invalid or expired session token"));
    }

    (socket.data as { user: AuthUser }).user = user;
    next();
  });

  app.io.on("connection", async (socket: Socket) => {
    const user = (socket.data as { user: AuthUser }).user;
    const socketKey = `${PORT}:${socket.id}`;

    socket.on(NEW_MESSAGE_CHANNEL, async (payload?: { message?: unknown }) => {
      if (typeof payload?.message !== "string") {
        return;
      }

      const trimmed = payload.message.trim();
      if (!trimmed || trimmed.length > MAX_MESSAGE_LENGTH) {
        return;
      }

      const outgoing: PublishedMessage = {
        id: randomUUID(),
        message: trimmed,
        userId: user.userId,
        username: user.username,
        createdAt: new Date().toISOString(),
      };

      await publisher.publish(NEW_MESSAGE_CHANNEL, JSON.stringify(outgoing));
    });

    socket.on("disconnect", async () => {
      try {
        const snapshot = await presence.removeSocket(socketKey);
        await publishPresence(snapshot);
      } catch (err) {
        console.error("Failed to remove socket presence:", err);
      }
    });

    try {
      const snapshot = await presence.addSocket(socketKey, user);
      await publishPresence(snapshot);
    } catch (err) {
      console.error("Failed to register socket presence:", err);
    }
  });

  subscriber.subscribe(
    PRESENCE_UPDATED_CHANNEL,
    (err: Error | null | undefined, count: unknown) => {
      if (err) {
        console.error(`Error subscribing to ${PRESENCE_UPDATED_CHANNEL}`, err);
        return;
      }
      console.log(
        `${count} clients subscribed to ${PRESENCE_UPDATED_CHANNEL} channel`
      );
    }
  );

  subscriber.subscribe(
    NEW_MESSAGE_CHANNEL,
    (err: Error | null | undefined, count: unknown) => {
      if (err) {
        console.error(`Error subscribing to ${NEW_MESSAGE_CHANNEL}`, err);
        return;
      }
      console.log(
        `${count} clients subscribed to ${NEW_MESSAGE_CHANNEL} channel`
      );
    }
  );

  subscriber.on("message", (channel: string, raw: string) => {
    if (channel === PRESENCE_UPDATED_CHANNEL) {
      try {
        const snapshot = JSON.parse(raw) as PresenceSnapshot;
        app.io.emit(PRESENCE_UPDATED_CHANNEL, snapshot);
      } catch (err) {
        console.error("Invalid presence payload:", err);
      }
      return;
    }

    if (channel === NEW_MESSAGE_CHANNEL) {
      try {
        const parsed = JSON.parse(raw) as PublishedMessage;
        app.io.emit(NEW_MESSAGE_CHANNEL, {
          ...parsed,
          port: PORT,
        });
      } catch (err) {
        console.error("Invalid message payload:", err);
      }
      return;
    }
  });

  app.get("/healthcheck", () => {
    return {
      status: "ok",
      port: PORT,
    };
  });

  return app;
}

async function main() {
  const app = await buildServer();

  const heartbeatTimer = setInterval(async () => {
    try {
      const { snapshot } = await presence.refreshAndPrune();
      if (snapshot) {
        await publishPresence(snapshot);
      }
    } catch (err) {
      console.error("Presence heartbeat error:", err);
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();

  try {
    await app.listen({
      port: PORT,
      host: HOST,
    });

    closeWithGrace({ delay: 2000 }, async ({ err }) => {
      clearInterval(heartbeatTimer);

      if (err) {
        console.error(err);
      }

      try {
        const snapshot = await presence.removeAllLocalSockets();
        if (snapshot) {
          await publishPresence(snapshot);
        }
      } catch (cleanupErr) {
        console.error("Error cleaning presence on shutdown:", cleanupErr);
      }

      await app.close();
      await publisher.quit();
      await subscriber.quit();
    });

    console.log(`Server started at http://${HOST}:${PORT}`);
  } catch (e) {
    clearInterval(heartbeatTimer);
    console.error(e);
    process.exit(1);
  }
}

main();
