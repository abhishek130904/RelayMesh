import { createHash, randomBytes, randomUUID } from "crypto";
import type { Pool } from "pg";
import { TOKEN_CONFIG } from "../config/env.js";

export interface IssuedRefreshToken {
  id: string;
  rawToken: string;
  familyId: string;
  expiresAt: Date;
}

export type RotateResult =
  | {
      ok: true;
      userId: string;
      token: IssuedRefreshToken;
    }
  | {
      ok: false;
      reason: "invalid" | "expired" | "reused";
      familyId?: string;
    };

export function hashRefreshToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function generateRawToken(): string {
  return randomBytes(32).toString("base64url");
}

export class TokenService {
  constructor(private readonly pool: Pool) {}

  async issueToken(input: {
    userId: string;
    ttlMs?: number;
    userAgent?: string | undefined;
    ip?: string | undefined;
  }): Promise<IssuedRefreshToken> {
    const id = randomUUID();
    const familyId = randomUUID();
    const rawToken = generateRawToken();
    const tokenHash = hashRefreshToken(rawToken);
    const expiresAt = new Date(
      Date.now() + (input.ttlMs ?? TOKEN_CONFIG.REFRESH_TTL_MS)
    );

    await this.pool.query(
      `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at, user_agent, ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        input.userId,
        tokenHash,
        familyId,
        expiresAt,
        input.userAgent?.slice(0, 256) ?? null,
        input.ip?.slice(0, 64) ?? null,
      ]
    );

    return { id, rawToken, familyId, expiresAt };
  }

  async rotateToken(input: {
    rawToken: string;
    userAgent?: string | undefined;
    ip?: string | undefined;
  }): Promise<RotateResult> {
    const tokenHash = hashRefreshToken(input.rawToken);
    const client = await this.pool.connect();

    try {
      await client.query("BEGIN");

      const rowRes = await client.query<{
        id: string;
        user_id: string;
        family_id: string;
        expires_at: Date;
        revoked_at: Date | null;
        is_guest: boolean;
        guest_expires_at: Date | null;
      }>(
        `SELECT rt.id, rt.user_id, rt.family_id, rt.expires_at, rt.revoked_at,
                u.is_guest, u.guest_expires_at
         FROM refresh_tokens rt
         JOIN users u ON u.id = rt.user_id
         WHERE rt.token_hash = $1
         FOR UPDATE OF rt`,
        [tokenHash]
      );

      const row = rowRes.rows[0];
      if (!row) {
        await client.query("ROLLBACK");
        return { ok: false, reason: "invalid" };
      }

      if (row.revoked_at !== null) {
        // Reuse of a previously rotated or revoked token invalidates the entire family.
        await client.query(
          `UPDATE refresh_tokens
           SET revoked_at = NOW()
           WHERE family_id = $1 AND revoked_at IS NULL`,
          [row.family_id]
        );
        await client.query("COMMIT");
        return { ok: false, reason: "reused", familyId: row.family_id };
      }

      const now = Date.now();
      const guestExpired =
        row.is_guest &&
        row.guest_expires_at !== null &&
        row.guest_expires_at.getTime() <= now;

      if (row.expires_at.getTime() <= now || guestExpired) {
        await client.query(
          `UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1 AND revoked_at IS NULL`,
          [row.family_id]
        );
        await client.query("COMMIT");
        return { ok: false, reason: "expired" };
      }

      const newId = randomUUID();
      const newRawToken = generateRawToken();
      const newTokenHash = hashRefreshToken(newRawToken);
      const ttlMs = row.is_guest
        ? Math.max(
            60_000,
            (row.guest_expires_at?.getTime() ?? now + TOKEN_CONFIG.GUEST_TTL_MS) -
              now
          )
        : TOKEN_CONFIG.REFRESH_TTL_MS;
      const newExpiresAt = new Date(now + ttlMs);

      await client.query(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at, user_agent, ip)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          newId,
          row.user_id,
          newTokenHash,
          row.family_id,
          newExpiresAt,
          input.userAgent?.slice(0, 256) ?? null,
          input.ip?.slice(0, 64) ?? null,
        ]
      );

      await client.query(
        `UPDATE refresh_tokens
         SET revoked_at = NOW(), replaced_by = $2
         WHERE id = $1`,
        [row.id, newId]
      );

      await client.query("COMMIT");

      return {
        ok: true,
        userId: row.user_id,
        token: {
          id: newId,
          rawToken: newRawToken,
          familyId: row.family_id,
          expiresAt: newExpiresAt,
        },
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async revokeByRawToken(rawToken: string): Promise<void> {
    const tokenHash = hashRefreshToken(rawToken);
    await this.pool.query(
      `UPDATE refresh_tokens
       SET revoked_at = NOW()
       WHERE token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash]
    );
  }

  async revokeAllForUser(userId: string): Promise<number> {
    const res = await this.pool.query(
      `UPDATE refresh_tokens
       SET revoked_at = NOW()
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId]
    );
    return res.rowCount ?? 0;
  }

  async cleanupExpiredTokens(): Promise<number> {
    const res = await this.pool.query(
      `DELETE FROM refresh_tokens
       WHERE expires_at < NOW() - INTERVAL '1 day'
          OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '7 days')`
    );
    return res.rowCount ?? 0;
  }
}
