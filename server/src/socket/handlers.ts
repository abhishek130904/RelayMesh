import { randomUUID } from "crypto";
import type { Redis } from "ioredis";
import type { Server, Socket } from "socket.io";
import { CHANNELS, DEFAULT_ROOMS, MAX_MESSAGE_LENGTH } from "../config/env.js";
import { verifyAuthToken, type AuthUser } from "../lib/auth.js";
import type { PresenceService } from "../services/presence.service.js";
import { RoomService, sanitizeRoomId } from "../services/room.service.js";
import {
  publishPresence,
  publishRooms,
  type PublishedDmMessage,
  type PublishedRoomMessage,
} from "./pubsub.js";

interface SocketDeps {
  io: Server;
  publisher: Redis;
  presence: PresenceService;
  rooms: RoomService;
  port: number;
  jwtSecret: string;
}

function sanitizeMessageText(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_MESSAGE_LENGTH) {
    return null;
  }
  return trimmed;
}

/** Registers Socket.IO handshake auth middleware and per-socket event handlers. */
export function registerSocketHandlers(deps: SocketDeps): void {
  const { io, publisher, presence, rooms, port, jwtSecret } = deps;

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

    // Join personal DM room + default channels synchronously before registering listeners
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
        const { added, rooms: updatedRooms } = await rooms.addRoom(roomId);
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
      async (payload?: { roomId?: unknown; message?: unknown }) => {
        const roomId = sanitizeRoomId(payload?.roomId);
        const text = sanitizeMessageText(payload?.message);
        if (!roomId || !text) {
          return;
        }

        if (!socket.rooms.has(`room:${roomId}`)) {
          await socket.join(`room:${roomId}`);
          const { added, rooms: updatedRooms } = await rooms.addRoom(roomId);
          if (added) {
            await publishRooms(publisher, updatedRooms);
          }
        }

        const outgoing: PublishedRoomMessage = {
          id: randomUUID(),
          scope: "room",
          roomId,
          message: text,
          userId: user.userId,
          username: user.username,
          createdAt: new Date().toISOString(),
        };

        await publisher.publish(
          CHANNELS.ROOM_MESSAGE,
          JSON.stringify(outgoing)
        );
      }
    );

    socket.on(
      CHANNELS.DM_MESSAGE,
      async (payload?: { toUserId?: unknown; message?: unknown }) => {
        if (typeof payload?.toUserId !== "string" || !payload.toUserId.trim()) {
          return;
        }
        const text = sanitizeMessageText(payload.message);
        if (!text) {
          return;
        }

        const outgoing: PublishedDmMessage = {
          id: randomUUID(),
          scope: "dm",
          fromUserId: user.userId,
          fromUsername: user.username,
          toUserId: payload.toUserId.trim(),
          message: text,
          createdAt: new Date().toISOString(),
        };

        await publisher.publish(CHANNELS.DM_MESSAGE, JSON.stringify(outgoing));
      }
    );

    socket.on("disconnect", async () => {
      try {
        const snapshot = await presence.removeSocket(socketKey);
        await publishPresence(publisher, snapshot);
      } catch (err) {
        console.error("Failed to remove socket presence:", err);
      }
    });

    try {
      const roomList = await rooms.ensureAndList();
      socket.emit(CHANNELS.ROOMS_UPDATED, { rooms: roomList });

      const snapshot = await presence.addSocket(socketKey, user);
      await publishPresence(publisher, snapshot);
    } catch (err) {
      console.error("Failed to initialize socket state:", err);
    }
  });
}
