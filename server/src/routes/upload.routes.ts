import type { FastifyInstance } from "fastify";
import {
  ALLOWED_IMAGE_TYPES,
  MAX_UPLOAD_BYTES,
  RATE_LIMITS,
} from "../config/env.js";
import { extractBearerToken, verifyAuthToken } from "../lib/auth.js";
import { createPresignedPutUrl, type S3Config } from "../lib/s3-presign.js";
import { generateUlid } from "../lib/ulid.js";
import type { RateLimitService } from "../services/rate-limit.service.js";

function sanitizeFilename(raw: unknown, fallbackExt: string): string {
  if (typeof raw !== "string") {
    return `image.${fallbackExt}`;
  }
  const base = raw.trim().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
  return base || `image.${fallbackExt}`;
}

/** Registers presigned direct-to-object-storage upload routes. */
export function registerUploadRoutes(
  app: FastifyInstance,
  deps: {
    s3: S3Config | null;
    rateLimit: RateLimitService;
    jwtSecret: string;
  }
): void {
  const { s3, rateLimit, jwtSecret } = deps;

  app.post("/uploads/presign", async (request, reply) => {
    const token = extractBearerToken(request.headers.authorization);
    const user = verifyAuthToken(token, jwtSecret);
    if (!user) {
      return reply
        .code(401)
        .send({ code: "UNAUTHORIZED", error: "Authentication required." });
    }

    if (!s3) {
      return reply.code(503).send({
        code: "STORAGE_UNAVAILABLE",
        error: "Object storage is not configured on this server.",
      });
    }

    const limitCheck = await rateLimit.consume(
      `upload:${user.userId}`,
      RATE_LIMITS.UPLOAD_LIMIT,
      RATE_LIMITS.UPLOAD_WINDOW_MS
    );
    if (!limitCheck.allowed) {
      const retrySeconds = Math.max(
        1,
        Math.ceil(limitCheck.retryAfterMs / 1000)
      );
      return reply
        .code(429)
        .header("Retry-After", String(retrySeconds))
        .send({
          error: `Upload rate limit exceeded. Try again in ${retrySeconds}s.`,
        });
    }

    const body = (request.body ?? {}) as {
      filename?: unknown;
      contentType?: unknown;
      sizeBytes?: unknown;
    };

    const contentType =
      typeof body.contentType === "string"
        ? body.contentType.trim().toLowerCase()
        : "";
    const ext = ALLOWED_IMAGE_TYPES.get(contentType);
    if (!ext) {
      return reply.code(400).send({
        error: "Only PNG, JPEG, WEBP, and GIF images are supported.",
      });
    }

    const sizeBytes = Number(body.sizeBytes);
    if (
      !Number.isFinite(sizeBytes) ||
      sizeBytes <= 0 ||
      sizeBytes > MAX_UPLOAD_BYTES
    ) {
      return reply.code(400).send({
        error: `Image size must be between 1 byte and ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`,
      });
    }

    const filename = sanitizeFilename(body.filename, ext);
    const key = `uploads/${user.userId}/${generateUlid()}.${ext}`;
    const uploadUrl = createPresignedPutUrl(s3, key, 300);
    const publicUrl = `${s3.publicBaseUrl}/${key}`;

    return {
      key,
      filename,
      contentType,
      sizeBytes,
      uploadUrl,
      publicUrl,
      expiresInSeconds: 300,
    };
  });
}
