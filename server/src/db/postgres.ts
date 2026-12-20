import { Pool } from "pg";
import { DEFAULT_ROOMS } from "../config/env.js";

const SCHEMA_LOCK_ID = 8842101;

export function createDbPool(databaseUrl: string): Pool {
  const needsSsl =
    databaseUrl.includes("sslmode=require") ||
    databaseUrl.includes(".neon.tech") ||
    databaseUrl.includes(".supabase.co");

  return new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  });
}

// Serialized with a Postgres advisory lock so all 3 containers boot cleanly against an empty DB.
export async function initDatabaseSchema(pool: Pool): Promise<void> {
  const client = await pool.connect();

  try {
    await client.query("SELECT pg_advisory_lock($1)", [SCHEMA_LOCK_ID]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        email TEXT,
        password_hash TEXT,
        display_name TEXT,
        is_guest BOOLEAN NOT NULL DEFAULT FALSE,
        guest_expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_login_at TIMESTAMPTZ
      );

      ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_guest BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS guest_expires_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower
        ON users (LOWER(username));

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower
        ON users (LOWER(email))
        WHERE email IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_users_guest_expires
        ON users (guest_expires_at)
        WHERE is_guest = TRUE;

      CREATE TABLE IF NOT EXISTS refresh_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        family_id TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        revoked_at TIMESTAMPTZ,
        replaced_by TEXT REFERENCES refresh_tokens(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        user_agent TEXT,
        ip TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family
        ON refresh_tokens (family_id);

      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user
        ON refresh_tokens (user_id);

      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_key TEXT NOT NULL,
        scope TEXT NOT NULL CHECK (scope IN ('room', 'dm')),
        room_id TEXT REFERENCES rooms(id) ON DELETE CASCADE,
        sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        sender_username TEXT NOT NULL,
        recipient_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        attachment JSONB,
        client_msg_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment JSONB;

      CREATE INDEX IF NOT EXISTS idx_messages_conv_id
        ON messages (conversation_key, id DESC);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_sender_client_id
        ON messages (sender_id, client_msg_id)
        WHERE client_msg_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS message_receipts (
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('delivered', 'read')),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (message_id, user_id)
      );

      CREATE INDEX IF NOT EXISTS idx_message_receipts_msg
        ON message_receipts (message_id);
    `);

    for (const roomId of DEFAULT_ROOMS) {
      await client.query(
        "INSERT INTO rooms (id) VALUES ($1) ON CONFLICT (id) DO NOTHING",
        [roomId]
      );
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [SCHEMA_LOCK_ID]);
    client.release();
  }
}
