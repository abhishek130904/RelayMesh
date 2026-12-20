import { randomBytes, randomUUID } from "crypto";
import type { Pool } from "pg";
import { TOKEN_CONFIG } from "../config/env.js";
import { hashPassword } from "../lib/password.js";

export interface PublicUser {
  userId: string;
  username: string;
  displayName: string;
  email: string | null;
  isGuest: boolean;
  guestExpiresAt: string | null;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface DirectoryUser {
  userId: string;
  username: string;
  displayName: string;
}

interface UserRow {
  id: string;
  username: string;
  email: string | null;
  password_hash: string | null;
  display_name: string | null;
  is_guest: boolean;
  guest_expires_at: Date | null;
  created_at: Date;
  last_login_at: Date | null;
}

// Known load/test accounts excluded from Find People search results.
const HIDDEN_SEARCH_USERNAMES = new Set(["loadtester", "burstuser"]);

function rowToPublicUser(row: UserRow): PublicUser {
  return {
    userId: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    email: row.email,
    isGuest: row.is_guest,
    guestExpiresAt: row.guest_expires_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    lastLoginAt: row.last_login_at?.toISOString() ?? null,
  };
}

export class UserService {
  constructor(private readonly pool: Pool) {}

  async register(input: {
    username: string;
    password: string;
    email?: string | undefined;
  }): Promise<
    | { ok: true; user: PublicUser }
    | { ok: false; code: "USERNAME_TAKEN" | "EMAIL_TAKEN"; message: string }
  > {
    const username = input.username.trim();
    const email = input.email?.trim().toLowerCase() || null;
    const passwordHash = await hashPassword(input.password);
    const id = randomUUID();

    const conflictUser = await this.pool.query(
      "SELECT 1 FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1",
      [username]
    );
    if (conflictUser.rows[0]) {
      return {
        ok: false,
        code: "USERNAME_TAKEN",
        message: "That username is already taken.",
      };
    }

    if (email) {
      const conflictEmail = await this.pool.query(
        "SELECT 1 FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        [email]
      );
      if (conflictEmail.rows[0]) {
        return {
          ok: false,
          code: "EMAIL_TAKEN",
          message: "An account with that email already exists.",
        };
      }
    }

    try {
      const res = await this.pool.query<UserRow>(
        `INSERT INTO users (id, username, email, password_hash, display_name, is_guest, last_login_at)
         VALUES ($1, $2, $3, $4, $5, FALSE, NOW())
         RETURNING *`,
        [id, username, email, passwordHash, username]
      );
      return { ok: true, user: rowToPublicUser(res.rows[0]!) };
    } catch (err) {
      const pgErr = err as { code?: string; constraint?: string };
      if (pgErr.code === "23505") {
        if (pgErr.constraint?.includes("email")) {
          return {
            ok: false,
            code: "EMAIL_TAKEN",
            message: "An account with that email already exists.",
          };
        }
        return {
          ok: false,
          code: "USERNAME_TAKEN",
          message: "That username is already taken.",
        };
      }
      throw err;
    }
  }

  async findForLogin(
    usernameOrEmail: string
  ): Promise<{ user: PublicUser; passwordHash: string | null } | null> {
    const identifier = usernameOrEmail.trim();
    const res = await this.pool.query<UserRow>(
      `SELECT * FROM users
       WHERE LOWER(username) = LOWER($1)
          OR (email IS NOT NULL AND LOWER(email) = LOWER($1))
       LIMIT 1`,
      [identifier]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      user: rowToPublicUser(row),
      passwordHash: row.password_hash,
    };
  }

  async touchLastLogin(userId: string): Promise<void> {
    await this.pool.query(
      "UPDATE users SET last_login_at = NOW() WHERE id = $1",
      [userId]
    );
  }

  async createGuest(): Promise<PublicUser> {
    const id = randomUUID();
    const suffix = randomBytes(3).toString("hex");
    const username = `guest_${suffix}`;
    const displayName = `Guest ${suffix.toUpperCase()}`;
    const expiresAt = new Date(Date.now() + TOKEN_CONFIG.GUEST_TTL_MS);

    const res = await this.pool.query<UserRow>(
      `INSERT INTO users (id, username, display_name, is_guest, guest_expires_at, last_login_at)
       VALUES ($1, $2, $3, TRUE, $4, NOW())
       RETURNING *`,
      [id, username, displayName, expiresAt]
    );
    return rowToPublicUser(res.rows[0]!);
  }

  async findById(userId: string): Promise<PublicUser | null> {
    const res = await this.pool.query<UserRow>(
      "SELECT * FROM users WHERE id = $1 LIMIT 1",
      [userId]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    if (
      row.is_guest &&
      row.guest_expires_at &&
      row.guest_expires_at.getTime() <= Date.now()
    ) {
      return null;
    }
    return rowToPublicUser(row);
  }

  async updateDisplayName(
    userId: string,
    displayName: string
  ): Promise<PublicUser | null> {
    const res = await this.pool.query<UserRow>(
      `UPDATE users SET display_name = $2 WHERE id = $1 RETURNING *`,
      [userId, displayName.trim()]
    );
    const row = res.rows[0];
    return row ? rowToPublicUser(row) : null;
  }

  async searchDirectory(
    query: string,
    excludeUserId: string
  ): Promise<DirectoryUser[]> {
    const q = query.trim();
    const hiddenList = Array.from(HIDDEN_SEARCH_USERNAMES);

    const res = await this.pool.query<{
      id: string;
      username: string;
      display_name: string | null;
    }>(
      `SELECT id, username, display_name
       FROM users
       WHERE is_guest = FALSE
         AND id <> $1
         AND LOWER(username) <> ALL($2::text[])
         AND ($3 = '' OR LOWER(username) LIKE '%' || LOWER($3) || '%' OR LOWER(COALESCE(display_name, '')) LIKE '%' || LOWER($3) || '%')
       ORDER BY LOWER(username) ASC
       LIMIT 25`,
      [excludeUserId, hiddenList, q]
    );

    return res.rows.map((r) => ({
      userId: r.id,
      username: r.username,
      displayName: r.display_name || r.username,
    }));
  }

  async cleanupExpiredGuests(): Promise<number> {
    const res = await this.pool.query(
      `DELETE FROM users
       WHERE is_guest = TRUE
         AND guest_expires_at IS NOT NULL
         AND guest_expires_at <= NOW()`
    );
    return res.rowCount ?? 0;
  }
}
