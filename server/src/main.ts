import closeWithGrace from "close-with-grace";
import { buildServer } from "./app.js";
import { loadConfig } from "./config/env.js";
import { HEARTBEAT_INTERVAL_MS } from "./services/presence.service.js";
import { publishPresence } from "./socket/pubsub.js";

async function main() {
  const config = loadConfig();
  const { app, redis, db, presence } = await buildServer(config);

  const heartbeatTimer = setInterval(async () => {
    try {
      const { snapshot } = await presence.refreshAndPrune();
      if (snapshot) {
        await publishPresence(redis.publisher, snapshot);
      }
    } catch (err) {
      console.error("Presence heartbeat error:", err);
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();

  try {
    await app.listen({ port: config.port, host: config.host });

    closeWithGrace({ delay: 2000 }, async ({ err }) => {
      clearInterval(heartbeatTimer);
      if (err) {
        console.error(err);
      }

      try {
        const snapshot = await presence.removeAllLocalSockets();
        if (snapshot) {
          await publishPresence(redis.publisher, snapshot);
        }
      } catch (cleanupErr) {
        console.error("Error cleaning presence on shutdown:", cleanupErr);
      }

      await app.close();
      await redis.close();
      await db.end();
    });

    console.log(`Server started at http://${config.host}:${config.port}`);
  } catch (err) {
    clearInterval(heartbeatTimer);
    console.error(err);
    process.exit(1);
  }
}

main();
