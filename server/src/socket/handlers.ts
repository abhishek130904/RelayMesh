import type { Redis } from "ioredis";
import type { Server, Socket } from "socket.io";
import {
  ALLOWED_IMAGE_TYPES,
  CHANNELS,
  DEFAULT_ROOMS,
  MAX_MESSAGE_LENGTH,
  MAX_UPLOAD_BYTES,
  RATE_LIMITS,
} from "../config/env.js";
import { verifyAuthToken, type AuthUser } from "../lib/auth.js";
import type { S3Config } from "../lib/s3-presign.js";
import type {
  MessageAttachment,
  MessageService,
} from "../services/message.service.js";
import type { PresenceService } from "../services/presence.service.js";
import type { RateLimitService } from "../services/rate-limit.service.js";
import { RoomService, sanitizeRoomId } from "../services/room.service.js";
import {
  publishPresence,
  publishRooms,
  type PublishedDmMessage,
  type PublishedRoomMessage,
  type PublishedTypingEvent,
} from "./pubsub.js";

interface SocketLogger {
  error: (obj: Record<string, unknown>, msg: string) => void;
}

interface SocketDeps {
  io: Server;
  publisher: Redis;
  presence: PresenceService;
  rooms: RoomService;
  messages: MessageService;
  rateLimit: RateLimitService;
  s3: S3Config | null;
  port: number;
  jwtSecret: string;
  logger: SocketLogger;
}

interface SendAck {
  ok: boolean;
  id?: string;
  createdAt?: string;
  error?: string;
  rateLimited?: boolean;
  retryAfterMs?: number;
}

function sanitizeMessageText(raw: unknown): string {
  if (typeof raw !== "string") {
    return "";
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_MESSAGE_LENGTH) {
    return trimmed.slice(0, MAX_MESSAGE_LENGTH);
  }
  return trimmed;
}

export function sanitizeAttachment(
  raw: unknown,
  userId: string,
  s3: S3Config | null
): MessageAttachment | null {
  if (!raw || typeof raw !== "object" || !s3) {
    return null;
  }

  const candidate = raw as Record<string, unknown>;
  const key = typeof candidate.key === "string" ? candidate.key.trim() : "";
  const url = typeof candidate.url === "string" ? candidate.url.trim() : "";
  const contentType =
    typeof candidate.contentType === "string"
      ? candidate.contentType.trim().toLowerCase()
      : "";
  const filename =
    typeof candidate.filename === "string"
      ? candidate.filename.trim().slice(0, 64)
      : "image";
  const sizeBytes = Number(candidate.sizeBytes);

  const expectedPrefix = `uploads/${userId}/`;
  const expectedUrl = `${s3.publicBaseUrl}/${key}`;

  if (
    !key.startsWith(expectedPrefix) ||
    key.includes("..") ||
    url !== expectedUrl ||
    !ALLOWED_IMAGE_TYPES.has(contentType) ||
    !Number.isFinite(sizeBytes) ||
    sizeBytes <= 0 ||
    sizeBytes > MAX_UPLOAD_BYTES
  ) {
    return null;
  }

  return {
    key,
    url,
    contentType,
    filename: filename || "image",
    sizeBytes,
  };
}

async function checkMessageRateLimit(
  socket: Socket,
  rateLimit: RateLimitService,
  userId: string
): Promise<{ allowed: boolean; error?: string; retryAfterMs?: number }> {
  const result = await rateLimit.consume(
    `msg:${userId}`,
    RATE_LIMITS.MESSAGE_LIMIT,
    RATE_LIMITS.MESSAGE_WINDOW_MS
  );

  if (result.allowed) {
    return { allowed: true };
  }

  const seconds = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
  const error = `Rate limit exceeded (max ${RATE_LIMITS.MESSAGE_LIMIT} messages / ${RATE_LIMITS.MESSAGE_WINDOW_MS / 1000}s). Wait ${seconds}s.`;

  socket.emit(CHANNELS.RATE_LIMITED, {
    error,
    retryAfterMs: result.retryAfterMs,
    limit: RATE_LIMITS.MESSAGE_LIMIT,
    windowMs: RATE_LIMITS.MESSAGE_WINDOW_MS,
  });

  return {
    allowed: false,
    error,
    retryAfterMs: result.retryAfterMs,
  };
}

/** Registers Socket.IO handshake auth middleware and per-socket event handlers. */
export function registerSocketHandlers(deps: SocketDeps): void {
  const {
    io,
    publisher,
    presence,
    rooms,
    messages,
    rateLimit,
    s3,
    port,
    jwtSecret,
    logger,
  } = deps;

  io.use((socket, next) => {
    const handshakeAuth = socket.handshake.auth as
      | { token?: unknown }
      | undefined;
    const authHeader = socket.handshake.headers.authorization;
    const bearerToken =
      typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice(7)
        : undefined;
    const token = handshakeAuth?.token ?? bearerToken;

    const user = verifyAuthToken(token, jwtSecret);
    if (!user) {
      return next(new Error("Unauthorized: invalid or expired session token"));
    }

    (socket.data as { user: AuthUser }).user = user;
    next();
  });

  io.on("connection", async (socket: Socket) => {
    const user = (socket.data as { user: AuthUser }).user;
    const socketKey = `${port}:${socket.id}`;

    void socket.join(`user:${user.userId}`);
    for (const defaultRoom of DEFAULT_ROOMS) {
      void socket.join(`room:${defaultRoom}`);
    }

    socket.on(
      CHANNELS.JOIN_ROOM,
      async (
        payload?: { roomId?: unknown },
        ack?: (res: { ok: boolean; roomId?: string; error?: string }) => void
      ) => {
        const roomId = sanitizeRoomId(payload?.roomId);
        if (!roomId) {
          ack?.({
            ok: false,
            error:
              "Room name must be 2–24 lowercase letters, numbers, or hyphens.",
          });
          return;
        }

        await socket.join(`room:${roomId}`);
        const { added, rooms: updatedRooms } = await rooms.addRoom(
          roomId,
          user.userId
        );
        if (added) {
          await publishRooms(publisher, updatedRooms);
        }

        ack?.({ ok: true, roomId });
      }
    );

    socket.on(CHANNELS.LEAVE_ROOM, async (payload?: { roomId?: unknown }) => {
      const roomId = sanitizeRoomId(payload?.roomId);
      if (!roomId || roomId === "general") {
        return;
      }
      await socket.leave(`room:${roomId}`);
    });

    socket.on(
      CHANNELS.ROOM_MESSAGE,
      async (
        payload?: {
          roomId?: unknown;
          message?: unknown;
          attachment?: unknown;
          clientMsgId?: unknown;
        },
        ack?: (res: SendAck) => void
      ) => {
        const roomId = sanitizeRoomId(payload?.roomId);
        const text = sanitizeMessageText(payload?.message);
        const attachment = sanitizeAttachment(payload?.attachment, user.userId, s3);
        if (!roomId || (!text && !attachment)) {
          ack?.({ ok: false, error: "Invalid room, message, or attachment." });
          return;
        }

        const rateCheck = await checkMessageRateLimit(
          socket,
          rateLimit,
          user.userId
        );
        if (!rateCheck.allowed) {
          ack?.({
            ok: false,
            rateLimited: true,
            ...(rateCheck.error ? { error: rateCheck.error } : {}),
            ...(rateCheck.retryAfterMs !== undefined
              ? { retryAfterMs: rateCheck.retryAfterMs }
              : {}),
          });
          return;
        }

        if (!socket.rooms.has(`room:${roomId}`)) {
          await socket.join(`room:${roomId}`);
          const { added, rooms: updatedRooms } = await rooms.addRoom(
            roomId,
            user.userId
          );
          if (added) {
            await publishRooms(publisher, updatedRooms);
          }
        }

        const clientMsgId =
          typeof payload?.clientMsgId === "string" && payload.clientMsgId.trim()
            ? payload.clientMsgId.trim()
            : undefined;

        try {
          const { saved, duplicate } = await messages.saveMessage({
            scope: "room",
            roomId,
            senderId: user.userId,
            senderUsername: user.username,
            message: text,
            ...(attachment ? { attachment } : {}),
            ...(clientMsgId ? { clientMsgId } : {}),
          });

          if (!duplicate) {
            const outgoing: PublishedRoomMessage = {
              id: saved.id,
              conversationKey: saved.conversationKey,
              scope: "room",
              roomId,
              message: saved.message,
              attachment: saved.attachment,
              userId: saved.senderId,
              username: saved.senderUsername,
              createdAt: saved.createdAt,
              receiptStatus: saved.receiptStatus,
            };

            await publisher.publish(
              CHANNELS.ROOM_MESSAGE,
              JSON.stringify(outgoing)
            );
          }

          ack?.({ ok: true, id: saved.id, createdAt: saved.createdAt });
        } catch (err) {
          logger.error(
            { err: err instanceof Error ? err.message : "unknown", roomId },
            "Failed to save room message"
          );
          ack?.({ ok: false, error: "Failed to persist message." });
        }
      }
    );

    socket.on(
      CHANNELS.DM_MESSAGE,
      async (
        payload?: {
          toUserId?: unknown;
          message?: unknown;
          attachment?: unknown;
          clientMsgId?: unknown;
        },
        ack?: (res: SendAck) => void
      ) => {
        if (typeof payload?.toUserId !== "string" || !payload.toUserId.trim()) {
          ack?.({ ok: false, error: "Invalid recipient." });
          return;
        }
        const text = sanitizeMessageText(payload.message);
        const attachment = sanitizeAttachment(payload.attachment, user.userId, s3);
        if (!text && !attachment) {
          ack?.({ ok: false, error: "Invalid message or attachment." });
          return;
        }

        const rateCheck = await checkMessageRateLimit(
          socket,
          rateLimit,
          user.userId
        );
        if (!rateCheck.allowed) {
          ack?.({
            ok: false,
            rateLimited: true,
            ...(rateCheck.error ? { error: rateCheck.error } : {}),
            ...(rateCheck.retryAfterMs !== undefined
              ? { retryAfterMs: rateCheck.retryAfterMs }
              : {}),
          });
          return;
        }

        const toUserId = payload.toUserId.trim();
        const clientMsgId =
          typeof payload?.clientMsgId === "string" && payload.clientMsgId.trim()
            ? payload.clientMsgId.trim()
            : undefined;

        try {
          const { saved, duplicate } = await messages.saveMessage({
            scope: "dm",
            senderId: user.userId,
            senderUsername: user.username,
            recipientId: toUserId,
            message: text,
            ...(attachment ? { attachment } : {}),
            ...(clientMsgId ? { clientMsgId } : {}),
          });

          if (!duplicate) {
            const outgoing: PublishedDmMessage = {
              id: saved.id,
              conversationKey: saved.conversationKey,
              scope: "dm",
              fromUserId: saved.senderId,
              fromUsername: saved.senderUsername,
              toUserId,
              message: saved.message,
              attachment: saved.attachment,
              createdAt: saved.createdAt,
              receiptStatus: saved.receiptStatus,
            };

            await publisher.publish(
              CHANNELS.DM_MESSAGE,
              JSON.stringify(outgoing)
            );
          }

          ack?.({ ok: true, id: saved.id, createdAt: saved.createdAt });
        } catch (err) {
          logger.error(
            { err: err instanceof Error ? err.message : "unknown" },
            "Failed to save DM message"
          );
          ack?.({ ok: false, error: "Failed to persist DM." });
        }
      }
    );

    socket.on(
      CHANNELS.TYPING,
      async (payload?: {
        scope?: unknown;
        targetId?: unknown;
        isTyping?: unknown;
      }) => {
        if (
          typeof payload?.targetId !== "string" ||
          typeof payload?.isTyping !== "boolean"
        ) {
          return;
        }

        if (payload.scope === "room") {
          const roomId = sanitizeRoomId(payload.targetId);
          if (!roomId) {
            return;
          }
          const event: PublishedTypingEvent = {
            scope: "room",
            roomId,
            userId: user.userId,
            username: user.username,
            isTyping: payload.isTyping,
          };
          await publisher.publish(CHANNELS.TYPING, JSON.stringify(event));
          return;
        }

        if (payload.scope === "dm" && payload.targetId.trim()) {
          const event: PublishedTypingEvent = {
            scope: "dm",
            toUserId: payload.targetId.trim(),
            userId: user.userId,
            username: user.username,
            isTyping: payload.isTyping,
          };
          await publisher.publish(CHANNELS.TYPING, JSON.stringify(event));
        }
      }
    );

    socket.on(
      CHANNELS.MESSAGE_ACK,
      async (payload?: { messageIds?: unknown; status?: unknown }) => {
        if (
          !Array.isArray(payload?.messageIds) ||
          (payload.status !== "delivered" && payload.status !== "read")
        ) {
          return;
        }

        const ids = payload.messageIds.filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0
        );
        if (ids.length === 0) {
          return;
        }

        try {
          const notifications = await messages.recordReceipts(
            user.userId,
            ids,
            payload.status
          );
          for (const notif of notifications) {
            await publisher.publish(
              CHANNELS.RECEIPT_UPDATED,
              JSON.stringify(notif)
            );
          }
        } catch (err) {
          logger.error(
            { err: err instanceof Error ? err.message : "unknown" },
            "Failed to record message receipts"
          );
        }
      }
    );

    socket.on("disconnect", async () => {
      try {
        const snapshot = await presence.removeSocket(socketKey);
        await publishPresence(publisher, snapshot);
      } catch (err) {
        logger.error(
          { err: err instanceof Error ? err.message : "unknown" },
          "Failed to remove socket presence"
        );
      }
    });

    try {
      const roomList = await rooms.ensureAndList();
      socket.emit(CHANNELS.ROOMS_UPDATED, { rooms: roomList });

      const snapshot = await presence.addSocket(socketKey, user);
      await publishPresence(publisher, snapshot);
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? err.message : "unknown" },
        "Failed to initialize socket state"
      );
    }
  });
}
