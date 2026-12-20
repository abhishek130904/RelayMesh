import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Pool } from "pg";
import { signAuthToken, verifyAuthToken } from "../src/lib/auth.js";
import {
  hashPassword,
  verifyDummyPassword,
  verifyPassword,
} from "../src/lib/password.js";
import { hashRefreshToken, TokenService } from "../src/services/token.service.js";

interface StoredToken {
  id: string;
  user_id: string;
  token_hash: string;
  family_id: string;
  expires_at: Date;
  revoked_at: Date | null;
  replaced_by: string | null;
  is_guest: boolean;
  guest_expires_at: Date | null;
}

function createFakePool() {
  const tokens = new Map<string, StoredToken>();

  async function query(sql: string, params: unknown[] = []) {
    const text = sql.replace(/\s+/g, " ").trim();

    if (text.startsWith("INSERT INTO refresh_tokens")) {
      const [id, user_id, token_hash, family_id, expires_at] = params as [
        string,
        string,
        string,
        string,
        Date,
      ];
      tokens.set(token_hash, {
        id,
        user_id,
        token_hash,
        family_id,
        expires_at,
        revoked_at: null,
        replaced_by: null,
        is_guest: false,
        guest_expires_at: null,
      });
      return { rows: [], rowCount: 1 };
    }

    if (text.includes("FROM refresh_tokens rt") && text.includes("WHERE rt.token_hash = $1")) {
      const hash = params[0] as string;
      const row = tokens.get(hash);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }

    if (text.includes("SET revoked_at = NOW() WHERE family_id = $1")) {
      const familyId = params[0] as string;
      let count = 0;
      for (const row of tokens.values()) {
        if (row.family_id === familyId && row.revoked_at === null) {
          row.revoked_at = new Date();
          count++;
        }
      }
      return { rows: [], rowCount: count };
    }

    if (text.includes("SET revoked_at = NOW(), replaced_by = $2 WHERE id = $1")) {
      const [id, replacedBy] = params as [string, string];
      for (const row of tokens.values()) {
        if (row.id === id) {
          row.revoked_at = new Date();
          row.replaced_by = replacedBy;
          return { rows: [], rowCount: 1 };
        }
      }
      return { rows: [], rowCount: 0 };
    }

    if (text.includes("WHERE token_hash = $1 AND revoked_at IS NULL")) {
      const row = tokens.get(params[0] as string);
      if (row && row.revoked_at === null) {
        row.revoked_at = new Date();
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    if (text.includes("WHERE user_id = $1 AND revoked_at IS NULL")) {
      const userId = params[0] as string;
      let count = 0;
      for (const row of tokens.values()) {
        if (row.user_id === userId && row.revoked_at === null) {
          row.revoked_at = new Date();
          count++;
        }
      }
      return { rows: [], rowCount: count };
    }

    return { rows: [], rowCount: 0 };
  }

  const pool = {
    query,
    connect: async () => ({
      query,
      release: () => undefined,
    }),
  } as unknown as Pool;

  return { pool, tokens };
}

describe("password hashing", () => {
  it("hashes with random per-user salt and verifies matching password", async () => {
    const hashA = await hashPassword("Sup3rS3cure!Pass");
    const hashB = await hashPassword("Sup3rS3cure!Pass");

    assert.match(hashA, /^scrypt\$32768\$8\$2\$/);
    assert.notEqual(hashA, hashB);
    assert.equal(await verifyPassword("Sup3rS3cure!Pass", hashA), true);
    assert.equal(await verifyPassword("WrongPassword!1", hashA), false);
  });

  it("rejects malformed hashes and supports dummy verification", async () => {
    assert.equal(await verifyPassword("anything", "not-a-valid-hash"), false);
    assert.equal(await verifyPassword("anything", "bcrypt$12$abc$def"), false);
    await assert.doesNotReject(() => verifyDummyPassword("missing-user-pass"));
  });
});

describe("JWT access tokens", () => {
  it("encodes only userId and username and verifies signature", () => {
    const secret = "test-secret-key-at-least-32-chars-long";
    const token = signAuthToken({ userId: "u-1", username: "alice" }, secret);
    const verified = verifyAuthToken(token, secret);

    assert.deepEqual(verified, { userId: "u-1", username: "alice" });
    assert.equal(verifyAuthToken(token, "wrong-secret"), null);
    assert.equal(verifyAuthToken("broken.token", secret), null);
  });
});

describe("refresh token rotation and reuse detection", () => {
  it("rotates tokens and revokes entire family on reuse", async () => {
    const { pool, tokens } = createFakePool();
    const service = new TokenService(pool);

    const issued = await service.issueToken({ userId: "user-1" });
    assert.equal(tokens.size, 1);

    const rotated = await service.rotateToken({ rawToken: issued.rawToken });
    assert.equal(rotated.ok, true);
    if (!rotated.ok) return;

    assert.equal(rotated.userId, "user-1");
    assert.equal(rotated.token.familyId, issued.familyId);
    assert.notEqual(rotated.token.rawToken, issued.rawToken);

    // Replaying the already-rotated token must revoke the whole family.
    const replay = await service.rotateToken({ rawToken: issued.rawToken });
    assert.deepEqual(replay, {
      ok: false,
      reason: "reused",
      familyId: issued.familyId,
    });

    // Newly rotated token from the same family must now fail as reused too.
    const afterReplay = await service.rotateToken({
      rawToken: rotated.token.rawToken,
    });
    assert.deepEqual(afterReplay, {
      ok: false,
      reason: "reused",
      familyId: issued.familyId,
    });

    assert.ok(tokens.get(hashRefreshToken(issued.rawToken))?.revoked_at);
    assert.ok(tokens.get(hashRefreshToken(rotated.token.rawToken))?.revoked_at);
  });

  it("revokes single token on logout and all families on logout-all", async () => {
    const { pool } = createFakePool();
    const service = new TokenService(pool);

    const sessionA = await service.issueToken({ userId: "user-1" });
    const sessionB = await service.issueToken({ userId: "user-1" });
    const sessionC = await service.issueToken({ userId: "user-2" });

    await service.revokeByRawToken(sessionA.rawToken);
    const revA = await service.rotateToken({ rawToken: sessionA.rawToken });
    assert.equal(revA.ok, false);

    const count = await service.revokeAllForUser("user-1");
    assert.equal(count, 1);

    const revB = await service.rotateToken({ rawToken: sessionB.rawToken });
    assert.equal(revB.ok, false);

    // Other user's session stays valid.
    const revC = await service.rotateToken({ rawToken: sessionC.rawToken });
    assert.equal(revC.ok, true);
  });
});
