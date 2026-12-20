import closeWithGrace from "close-with-grace";
import { buildServer } from "./app.js";
import { loadConfig, TOKEN_CONFIG } from "./config/env.js";
import { HEARTBEAT_INTERVAL_MS } from "./services/presence.service.js";
import { publishPresence } from "./socket/pubsub.js";

async function main() {
  const config = loadConfig();
  const { app, redis, db, presence, users, tokens } = await buildServer(config);

  const heartbeatTimer = setInterval(async () => {
    try {
      const { snapshot } = await presence.refreshAndPrune();
      if (snapshot) {
        await publishPresence(redis.publisher, snapshot);
      }
    } catch (err) {
      app.log.error({ err }, "Presence heartbeat error");
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();

  const cleanupTimer = setInterval(async () => {
    try {
      const [removedGuests, removedTokens] = await Promise.all([
        users.cleanupExpiredGuests(),
        tokens.cleanupExpiredTokens(),
      ]);
      if (removedGuests > 0 || removedTokens > 0) {
        app.log.info(
          { removedGuests, removedTokens },
          "Cleaned up expired guests and refresh tokens"
        );
      }
    } catch (err) {
      app.log.error({ err }, "Expired session cleanup error");
    }
  }, TOKEN_CONFIG.CLEANUP_INTERVAL_MS);
  cleanupTimer.unref();

  try {
    await app.listen({ port: config.port, host: config.host });

    closeWithGrace({ delay: 2000 }, async ({ err }) => {
      clearInterval(heartbeatTimer);
      clearInterval(cleanupTimer);
      if (err) {
        app.log.error({ err }, "Closing server due to error");
      }

      try {
        const snapshot = await presence.removeAllLocalSockets();
        if (snapshot) {
          await publishPresence(redis.publisher, snapshot);
        }
      } catch (cleanupErr) {
        app.log.error({ err: cleanupErr }, "Error cleaning presence on shutdown");
      }

      await app.close();
      await redis.close();
      await db.end();
    });

    app.log.info({ host: config.host, port: config.port }, "Server started");
  } catch (err) {
    clearInterval(heartbeatTimer);
    clearInterval(cleanupTimer);
    app.log.error({ err }, "Server failed to start");
    process.exit(1);
  }
}

main();
