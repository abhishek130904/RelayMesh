import { randomUUID } from "crypto";
import dotenv from "dotenv";
import fastify from "fastify";
import fastifyCors from "@fastify/cors";
import fastifyIO from "fastify-socket.io";
import { Redis } from "ioredis";
import closeWithGrace from "close-with-grace";
import type { Server, Socket } from "socket.io";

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

const CONNECTION_COUNT_KEY = "chat:connection-count";
const CONNECTION_COUNT_UPDATED_CHANNEL = "chat:connection-count-updated";
const NEW_MESSAGE_CHANNEL = "chat:new-message";

if (!UPSTASH_REDIS_REST_URL) {
  console.error("missing UPSTASH_REDIS_REST_URL");
  process.exit(1);
}

const publisher = new Redis(UPSTASH_REDIS_REST_URL);
const subscriber = new Redis(UPSTASH_REDIS_REST_URL);

publisher.on("error", (err: Error) => {
  console.error("Redis publisher error:", err.message);
});

subscriber.on("error", (err: Error) => {
  console.error("Redis subscriber error:", err.message);
});

let connectedClients = 0;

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

  const currentCount = await publisher.get(CONNECTION_COUNT_KEY);

  if (!currentCount) {
    await publisher.set(CONNECTION_COUNT_KEY, 0);
  }

  app.io.on("connection", async (socket: Socket) => {
    connectedClients++;

    socket.on(NEW_MESSAGE_CHANNEL, async (payload?: { message?: string }) => {
      const message = payload?.message;

      if (!message) {
        return;
      }

      console.log("rest", message);
      await publisher.publish(NEW_MESSAGE_CHANNEL, message.toString());
    });

    socket.on("disconnect", async () => {
      connectedClients--;
      const decrResult = await publisher.decr(CONNECTION_COUNT_KEY);
      await publisher.publish(
        CONNECTION_COUNT_UPDATED_CHANNEL,
        String(decrResult)
      );
    });

    const incResult = await publisher.incr(CONNECTION_COUNT_KEY);

    await publisher.publish(
      CONNECTION_COUNT_UPDATED_CHANNEL,
      String(incResult)
    );
  });

  subscriber.subscribe(
    CONNECTION_COUNT_UPDATED_CHANNEL,
    (err: Error | null | undefined, count: unknown) => {
      if (err) {
        console.error(
          `Error subscribing to ${CONNECTION_COUNT_UPDATED_CHANNEL}`,
          err
        );
        return;
      }

      console.log(
        `${count} clients subscribed to ${CONNECTION_COUNT_UPDATED_CHANNEL} channel`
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

  subscriber.on("message", (channel: string, text: string) => {
    if (channel === CONNECTION_COUNT_UPDATED_CHANNEL) {
      app.io.emit(CONNECTION_COUNT_UPDATED_CHANNEL, {
        count: text,
      });

      return;
    }

    if (channel === NEW_MESSAGE_CHANNEL) {
      app.io.emit(NEW_MESSAGE_CHANNEL, {
        message: text,
        id: randomUUID(),
        createdAt: new Date(),
        port: PORT,
      });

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

  try {
    await app.listen({
      port: PORT,
      host: HOST,
    });

    closeWithGrace({ delay: 2000 }, async ({ err }) => {
      if (err) {
        console.error(err);
      }

      if (connectedClients > 0) {
        const currentCount = parseInt(
          (await publisher.get(CONNECTION_COUNT_KEY)) || "0",
          10
        );

        const newCount = Math.max(currentCount - connectedClients, 0);

        await publisher.set(CONNECTION_COUNT_KEY, newCount);
      }

      await app.close();
      await publisher.quit();
      await subscriber.quit();
    });

    console.log(`Server started at http://${HOST}:${PORT}`);
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
}

main();