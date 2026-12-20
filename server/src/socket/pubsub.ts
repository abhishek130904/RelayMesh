import type { Redis } from "ioredis";
import type { Server } from "socket.io";
import { CHANNELS } from "../config/env.js";
import type {
  MessageAttachment,
  ReceiptUpdateNotification,
} from "../services/message.service.js";
import type { PresenceSnapshot } from "../services/presence.service.js";

export interface PublishedRoomMessage {
  id: string;
  conversationKey: string;
  scope: "room";
  roomId: string;
  message: string;
  attachment: MessageAttachment | null;
  userId: string;
  username: string;
  createdAt: string;
  receiptStatus: "sent" | "delivered" | "read";
}

export interface PublishedDmMessage {
  id: string;
  conversationKey: string;
  scope: "dm";
  fromUserId: string;
  fromUsername: string;
  toUserId: string;
  message: string;
  attachment: MessageAttachment | null;
  createdAt: string;
  receiptStatus: "sent" | "delivered" | "read";
}

export interface PublishedTypingEvent {
  scope: "room" | "dm";
  roomId?: string;
  toUserId?: string;
  userId: string;
  username: string;
  isTyping: boolean;
}

/** Publishes presence snapshots to all server instances via Redis. */
export async function publishPresence(
  publisher: Redis,
  snapshot: PresenceSnapshot
): Promise<void> {
  await publisher.publish(CHANNELS.PRESENCE_UPDATED, JSON.stringify(snapshot));
}

/** Publishes the updated room list to all server instances via Redis. */
export async function publishRooms(
  publisher: Redis,
  rooms: string[]
): Promise<void> {
  await publisher.publish(CHANNELS.ROOMS_UPDATED, JSON.stringify({ rooms }));
}

interface PubSubLogger {
  info: (obj: Record<string, unknown>, msg: string) => void;
  error: (obj: Record<string, unknown>, msg: string) => void;
}

/** Subscribes to Redis Pub/Sub channels and relays events to local Socket.IO rooms. */
export function registerPubSubRelay(
  subscriber: Redis,
  io: Server,
  port: number,
  logger: PubSubLogger
): void {
  const channels = [
    CHANNELS.PRESENCE_UPDATED,
    CHANNELS.ROOMS_UPDATED,
    CHANNELS.ROOM_MESSAGE,
    CHANNELS.DM_MESSAGE,
    CHANNELS.TYPING,
    CHANNELS.RECEIPT_UPDATED,
  ];

  for (const channel of channels) {
    subscriber.subscribe(
      channel,
      (err: Error | null | undefined, count: unknown) => {
        if (err) {
          logger.error({ channel, err: err.message }, "Redis subscribe failed");
          return;
        }
        logger.info({ channel, count }, "Redis channel subscribed");
      }
    );
  }

  subscriber.on("message", (channel: string, raw: string) => {
    try {
      if (channel === CHANNELS.PRESENCE_UPDATED) {
        const snapshot = JSON.parse(raw) as PresenceSnapshot;
        io.emit(CHANNELS.PRESENCE_UPDATED, snapshot);
        return;
      }

      if (channel === CHANNELS.ROOMS_UPDATED) {
        const payload = JSON.parse(raw) as { rooms: string[] };
        io.emit(CHANNELS.ROOMS_UPDATED, payload);
        return;
      }

      if (channel === CHANNELS.ROOM_MESSAGE) {
        const parsed = JSON.parse(raw) as PublishedRoomMessage;
        io.to(`room:${parsed.roomId}`).emit(CHANNELS.ROOM_MESSAGE, {
          ...parsed,
          port,
        });
        return;
      }

      if (channel === CHANNELS.DM_MESSAGE) {
        const parsed = JSON.parse(raw) as PublishedDmMessage;
        const payload = { ...parsed, port };

        if (parsed.fromUserId === parsed.toUserId) {
          io.to(`user:${parsed.toUserId}`).emit(CHANNELS.DM_MESSAGE, payload);
        } else {
          io.to(`user:${parsed.toUserId}`)
            .to(`user:${parsed.fromUserId}`)
            .emit(CHANNELS.DM_MESSAGE, payload);
        }
        return;
      }

      if (channel === CHANNELS.TYPING) {
        const parsed = JSON.parse(raw) as PublishedTypingEvent;
        if (parsed.scope === "room" && parsed.roomId) {
          io.to(`room:${parsed.roomId}`).emit(CHANNELS.TYPING, parsed);
        } else if (parsed.scope === "dm" && parsed.toUserId) {
          io.to(`user:${parsed.toUserId}`).emit(CHANNELS.TYPING, parsed);
        }
        return;
      }

      if (channel === CHANNELS.RECEIPT_UPDATED) {
        const parsed = JSON.parse(raw) as ReceiptUpdateNotification;
        io.to(`user:${parsed.senderId}`).emit(CHANNELS.RECEIPT_UPDATED, parsed);
        return;
      }
    } catch (err) {
      logger.error(
        { channel, err: err instanceof Error ? err.message : "unknown" },
        "Invalid payload on Redis channel"
      );
    }
  });
}
