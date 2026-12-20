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
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export const ALLOWED_IMAGE_TYPES = new Map<string, string>([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);

export const TOKEN_CONFIG = {
  ACCESS_TTL_SECONDS: 15 * 60, // 15 minutes
  REFRESH_TTL_MS: 7 * 24 * 60 * 60 * 1000, // 7 days
  GUEST_TTL_MS: 24 * 60 * 60 * 1000, // 24 hours
  REFRESH_COOKIE_NAME: "relaychat_refresh",
  CLEANUP_INTERVAL_MS: 60 * 60 * 1000, // hourly
} as const;

export const RATE_LIMITS = {
  MESSAGE_LIMIT: 10,
  MESSAGE_WINDOW_MS: 10_000,
  REGISTER_IP_LIMIT: 10,
  REGISTER_IP_WINDOW_MS: 60_000,
  REGISTER_USER_LIMIT: 5,
  REGISTER_USER_WINDOW_MS: 60_000,
  LOGIN_IP_LIMIT: 20,
  LOGIN_IP_WINDOW_MS: 60_000,
  LOGIN_FAIL_MAX: 5,
  LOGIN_LOCKOUT_MS: 15 * 60 * 1000,
  REFRESH_IP_LIMIT: 30,
  REFRESH_IP_WINDOW_MS: 60_000,
  GUEST_IP_LIMIT: 10,
  GUEST_IP_WINDOW_MS: 60_000,
  UPLOAD_LIMIT: 10,
  UPLOAD_WINDOW_MS: 60_000,
} as const;

export interface CookieConfig {
  secure: boolean;
  sameSite: "lax" | "none" | "strict";
  domain: string | undefined;
}

export interface AppConfig {
  nodeEnv: string;
  port: number;
  host: string;
  corsOrigins: string | string[];
  redisUrl: string;
  databaseUrl: string;
  jwtSecret: string;
  cookie: CookieConfig;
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

function loadCookieConfig(nodeEnv: string): CookieConfig {
  const isProd = nodeEnv === "production";
  const rawSecure = process.env.COOKIE_SECURE?.trim().toLowerCase();
  const rawSameSite = process.env.COOKIE_SAMESITE?.trim().toLowerCase();
  const domain = process.env.COOKIE_DOMAIN?.trim() || undefined;

  const sameSite: "lax" | "none" | "strict" =
    rawSameSite === "none" || rawSameSite === "strict" ? rawSameSite : "lax";

  // Browsers require Secure when SameSite=None
  const secure =
    sameSite === "none"
      ? true
      : rawSecure === "true"
        ? true
        : rawSecure === "false"
          ? false
          : isProd;

  return { secure, sameSite, domain };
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

export function loadConfig(): AppConfig {
  const nodeEnv = process.env.NODE_ENV || "development";
  const redisUrl =
    process.env.REDIS_URL?.trim() || process.env.UPSTASH_REDIS_REST_URL?.trim();
  if (!redisUrl) {
    console.error("missing REDIS_URL / UPSTASH_REDIS_REST_URL");
    process.exit(1);
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error("missing DATABASE_URL");
    process.exit(1);
  }

  const jwtSecret = process.env.JWT_SECRET?.trim();
  if (!jwtSecret && nodeEnv === "production") {
    console.error("missing JWT_SECRET in production");
    process.exit(1);
  }
  if (!jwtSecret) {
    console.warn("JWT_SECRET not set; using development fallback secret");
  }

  return {
    nodeEnv,
    port: parseInt(process.env.PORT || "3001", 10),
    host: process.env.HOST || "0.0.0.0",
    corsOrigins: parseCorsOrigins(
      process.env.CORS_ORIGIN || "http://localhost:3000"
    ),
    redisUrl,
    databaseUrl,
    jwtSecret: jwtSecret || "dev-local-jwt-secret-change-in-prod",
    cookie: loadCookieConfig(nodeEnv),
    s3: loadS3Config(),
  };
}
