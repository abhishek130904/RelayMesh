import type { Redis } from "ioredis";
import type { Pool } from "pg";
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

function sortRooms(rooms: string[]): string[] {
  const defaultOrder = new Map<string, number>(
    DEFAULT_ROOMS.map((room, index) => [room, index])
  );

  return [...rooms].sort((a, b) => {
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

/** Manages shared chat rooms backed by Postgres and cached in a Redis Set. */
export class RoomService {
  constructor(
    private readonly redis: Redis,
    private readonly pool: Pool
  ) {}

  async ensureAndList(): Promise<string[]> {
    const cached = await this.redis.smembers(ROOMS_SET_KEY);
    if (cached.length >= DEFAULT_ROOMS.length) {
      return sortRooms(cached);
    }

    const dbRes = await this.pool.query<{ id: string }>(
      "SELECT id FROM rooms ORDER BY created_at ASC"
    );
    const dbRooms = dbRes.rows.map((r) => r.id);

    if (dbRooms.length > 0) {
      await this.redis.sadd(ROOMS_SET_KEY, ...dbRooms);
    }

    return sortRooms(dbRooms);
  }

  async addRoom(
    roomId: string,
    createdBy?: string
  ): Promise<{ added: boolean; rooms: string[] }> {
    const insertRes = await this.pool.query(
      "INSERT INTO rooms (id, created_by) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING",
      [roomId, createdBy ?? null]
    );
    await this.redis.sadd(ROOMS_SET_KEY, roomId);

    const dbRes = await this.pool.query<{ id: string }>("SELECT id FROM rooms");
    const rooms = sortRooms(dbRes.rows.map((r) => r.id));

    return {
      added: (insertRes.rowCount ?? 0) > 0,
      rooms,
    };
  }
}
