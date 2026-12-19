import type { Redis } from "ioredis";
import { DEFAULT_ROOMS } from "../config/env.js";

const ROOMS_SET_KEY = "chat:rooms";

/** Validates and normalizes room identifiers (2–24 lowercase alphanumeric/hyphen chars). */
export function sanitizeRoomId(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, "")
    .replace(/\s+/g, "-");
  if (!/^[a-z0-9][a-z0-9-]{1,23}$/.test(normalized)) {
    return null;
  }
  return normalized;
}

/** Manages shared chat rooms in Redis across all server instances. */
export class RoomService {
  constructor(private readonly redis: Redis) {}

  async ensureAndList(): Promise<string[]> {
    const existing = await this.redis.smembers(ROOMS_SET_KEY);
    const missingDefaults = DEFAULT_ROOMS.filter(
      (room) => !existing.includes(room)
    );

    if (missingDefaults.length > 0) {
      await this.redis.sadd(ROOMS_SET_KEY, ...missingDefaults);
    }

    const all = await this.redis.smembers(ROOMS_SET_KEY);
    const defaultOrder = new Map<string, number>(
      DEFAULT_ROOMS.map((room, index) => [room, index])
    );

    return all.sort((a, b) => {
      const idxA = defaultOrder.get(a);
      const idxB = defaultOrder.get(b);
      if (idxA !== undefined && idxB !== undefined) {
        return idxA - idxB;
      }
      if (idxA !== undefined) {
        return -1;
      }
      if (idxB !== undefined) {
        return 1;
      }
      return a.localeCompare(b);
    });
  }

  async addRoom(roomId: string): Promise<{ added: boolean; rooms: string[] }> {
    const addedCount = await this.redis.sadd(ROOMS_SET_KEY, roomId);
    const rooms = await this.ensureAndList();
    return { added: addedCount > 0, rooms };
  }
}
