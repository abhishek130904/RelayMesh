import { Redis } from "ioredis";

export interface RedisClients {
  publisher: Redis;
  subscriber: Redis;
  close: () => Promise<void>;
}

/** Creates dedicated Redis publisher and subscriber connections (Redis forbids regular commands on subscribed connections). */
export function createRedisClients(redisUrl: string): RedisClients {
  const publisher = new Redis(redisUrl);
  const subscriber = new Redis(redisUrl);

  publisher.on("error", (err: Error) => {
    console.error("Redis publisher error:", err.message);
  });

  subscriber.on("error", (err: Error) => {
    console.error("Redis subscriber error:", err.message);
  });

  return {
    publisher,
    subscriber,
    close: async () => {
      await Promise.all([publisher.quit(), subscriber.quit()]);
    },
  };
}
