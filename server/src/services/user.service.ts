import { randomUUID } from "crypto";
import type { Pool } from "pg";
import { sanitizeUsername, type AuthUser } from "../lib/auth.js";

/** Manages persistent user identities in Postgres. */
export class UserService {
  constructor(private readonly pool: Pool) {}

  async findOrCreate(rawUsername: unknown): Promise<AuthUser | null> {
    const username = sanitizeUsername(rawUsername);
    if (!username) {
      return null;
    }

    const existing = await this.pool.query<{ id: string; username: string }>(
      "SELECT id, username FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1",
      [username]
    );

    if (existing.rows[0]) {
      return {
        userId: existing.rows[0].id,
        username: existing.rows[0].username,
      };
    }

    const newId = randomUUID();
    try {
      const inserted = await this.pool.query<{ id: string; username: string }>(
        "INSERT INTO users (id, username) VALUES ($1, $2) RETURNING id, username",
        [newId, username]
      );
      const row = inserted.rows[0]!;
      return { userId: row.id, username: row.username };
    } catch {
      // Handle concurrent signup race for the same username
      const retry = await this.pool.query<{ id: string; username: string }>(
        "SELECT id, username FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1",
        [username]
      );
      if (retry.rows[0]) {
        return {
          userId: retry.rows[0].id,
          username: retry.rows[0].username,
        };
      }
      throw new Error("Failed to resolve user identity");
    }
  }

  async findById(userId: string): Promise<AuthUser | null> {
    const res = await this.pool.query<{ id: string; username: string }>(
      "SELECT id, username FROM users WHERE id = $1 LIMIT 1",
      [userId]
    );
    const row = res.rows[0];
    return row ? { userId: row.id, username: row.username } : null;
  }

  async listUsers(): Promise<AuthUser[]> {
    const res = await this.pool.query<{ id: string; username: string }>(
      "SELECT id, username FROM users ORDER BY LOWER(username) ASC LIMIT 100"
    );
    return res.rows.map((r) => ({ userId: r.id, username: r.username }));
  }
}
