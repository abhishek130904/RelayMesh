import dotenv from "dotenv";
import type { S3Config } from "../lib/s3-presign.js";

dotenv.config();

export const CHANNELS = {
  PRESENCE_UPDATED: "chat:presence-updated",
  ROOMS_UPDATED: "chat:rooms-updated",
  ROOM_MESSAGE: "chat:room-message",
  DM_MESSAGE: "chat:dm-message",
  JOIN_ROOM: "chat:join-room",
  LEAVE_ROOM: "chat:leave-room",
  TYPING: "chat:typing",
  MESSAGE_ACK: "chat:message-ack",
  RECEIPT_UPDATED: "chat:receipt-updated",
  RATE_LIMITED: "chat:rate-limited",
} as const;

export const DEFAULT_ROOMS = ["general", "engineering", "random"] as const;
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_IMAGE_TYPES = new Map<string, string>([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);

export const RATE_LIMITS = {
  MESSAGE_LIMIT: 10,
  MESSAGE_WINDOW_MS: 10_000,
  AUTH_LIMIT: 15,
  AUTH_WINDOW_MS: 60_000,
  UPLOAD_LIMIT: 10,
  UPLOAD_WINDOW_MS: 60_000,
} as const;

export interface AppConfig {
  port: number;
  host: string;
  corsOrigins: string | string[];
  redisUrl: string;
  databaseUrl: string;
  jwtSecret: string;
  s3: S3Config | null;
}

function parseCorsOrigins(raw: string): string | string[] {
  const list = raw
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (list.length <= 1) {
    return list[0] ?? "http://localhost:3000";
  }
  return list;
}

function loadS3Config(): S3Config | null {
  const endpoint = process.env.S3_ENDPOINT?.trim();
  const bucket = process.env.S3_BUCKET?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  const normalizedEndpoint = endpoint.replace(/\/+$/, "");
  const internalEndpoint = (
    process.env.S3_INTERNAL_ENDPOINT?.trim() || normalizedEndpoint
  ).replace(/\/+$/, "");
  const publicBaseUrl = (
    process.env.S3_PUBLIC_URL?.trim() || `${normalizedEndpoint}/${bucket}`
  ).replace(/\/+$/, "");

  return {
    endpoint: normalizedEndpoint,
    internalEndpoint,
    region: process.env.S3_REGION?.trim() || "us-east-1",
    bucket,
    accessKeyId,
    secretAccessKey,
    publicBaseUrl,
    autoCreateBucket: process.env.S3_AUTO_CREATE_BUCKET === "true",
  };
}

/** Loads and validates runtime environment configuration. */
export function loadConfig(): AppConfig {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  if (!redisUrl) {
    console.error("missing UPSTASH_REDIS_REST_URL");
    process.exit(1);
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("missing DATABASE_URL");
    process.exit(1);
  }

  if (!process.env.JWT_SECRET) {
    console.warn("JWT_SECRET not set; using development fallback secret");
  }

  return {
    port: parseInt(process.env.PORT || "3001", 10),
    host: process.env.HOST || "0.0.0.0",
    corsOrigins: parseCorsOrigins(
      process.env.CORS_ORIGIN || "http://localhost:3000"
    ),
    redisUrl,
    databaseUrl,
    jwtSecret: process.env.JWT_SECRET || "dev-local-jwt-secret-change-in-prod",
    s3: loadS3Config(),
  };
}
