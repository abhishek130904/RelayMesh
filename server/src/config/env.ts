import dotenv from "dotenv";

dotenv.config();

export const CHANNELS = {
  PRESENCE_UPDATED: "chat:presence-updated",
  ROOMS_UPDATED: "chat:rooms-updated",
  ROOM_MESSAGE: "chat:room-message",
  DM_MESSAGE: "chat:dm-message",
  JOIN_ROOM: "chat:join-room",
  LEAVE_ROOM: "chat:leave-room",
} as const;

export const DEFAULT_ROOMS = ["general", "engineering", "random"] as const;
export const MAX_MESSAGE_LENGTH = 2000;

export interface AppConfig {
  port: number;
  host: string;
  corsOrigin: string;
  redisUrl: string;
  jwtSecret: string;
}

/** Loads and validates runtime environment configuration. */
export function loadConfig(): AppConfig {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  if (!redisUrl) {
    console.error("missing UPSTASH_REDIS_REST_URL");
    process.exit(1);
  }

  if (!process.env.JWT_SECRET) {
    console.warn("JWT_SECRET not set; using development fallback secret");
  }

  return {
    port: parseInt(process.env.PORT || "3001", 10),
    host: process.env.HOST || "0.0.0.0",
    corsOrigin: process.env.CORS_ORIGIN || "http://localhost:3000",
    redisUrl,
    jwtSecret: process.env.JWT_SECRET || "dev-local-jwt-secret-change-in-prod",
  };
}
