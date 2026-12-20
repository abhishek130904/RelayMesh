import type { Redis } from "ioredis";
import type { Pool } from "pg";
import { generateUlid } from "../lib/ulid.js";

const CACHE_MAX_ITEMS = 50;
const CACHE_TTL_SECONDS = 3600;

export type ReceiptStatus = "sent" | "delivered" | "read";

export interface MessageAttachment {
  key: string;
  url: string;
  contentType: string;
  filename: string;
  sizeBytes: number;
}

export interface StoredMessage {
  id: string;
  conversationKey: string;
  scope: "room" | "dm";
  roomId: string | null;
  senderId: string;
  senderUsername: string;
  recipientId: string | null;
  message: string;
  attachment: MessageAttachment | null;
  createdAt: string;
  receiptStatus: ReceiptStatus;
}

export interface HistoryPage {
  messages: StoredMessage[];
  nextCursor: string | null;
  hasMore: boolean;
  source: "redis-cache" | "postgres";
}

export interface DmConversationSummary {
  peerUserId: string;
  peerUsername: string;
  peerDisplayName: string;
  lastMessageAt: string;
  lastMessagePreview: string;
}

export interface ReceiptUpdateNotification {
  conversationKey: string;
  scope: "room" | "dm";
  roomId: string | null;
  senderId: string;
  recipientId: string | null;
  messageIds: string[];
  status: "delivered" | "read";
}

interface MessageRow {
  id: string;
  conversation_key: string;
  scope: "room" | "dm";
  room_id: string | null;
  sender_id: string;
  sender_username: string;
  recipient_id: string | null;
  body: string;
  attachment: MessageAttachment | null;
  created_at: Date;
}

function cacheKeyFor(conversationKey: string): string {
  return `chat:cache:msgs:${conversationKey}`;
}

/** Computes canonical conversation key for 1-to-1 DMs regardless of sender/recipient direction. */
export function getDmConversationKey(userA: string, userB: string): string {
  return `dm:${[userA, userB].sort().join(":")}`;
}

function rowToStoredMessage(
  row: MessageRow,
  receiptStatus: ReceiptStatus = "sent"
): StoredMessage {
  return {
    id: row.id,
    conversationKey: row.conversation_key,
    scope: row.scope,
    roomId: row.room_id,
    senderId: row.sender_id,
    senderUsername: row.sender_username,
    recipientId: row.recipient_id,
    message: row.body,
    attachment: row.attachment ?? null,
    createdAt: row.created_at.toISOString(),
    receiptStatus,
  };
}

/** Manages durable Postgres persistence, Redis hot caching, cursor history, and delivery receipts. */
export class MessageService {
  constructor(
    private readonly pool: Pool,
    private readonly redis: Redis
  ) {}

  async saveMessage(input: {
    scope: "room" | "dm";
    roomId?: string;
    senderId: string;
    senderUsername: string;
    recipientId?: string;
    message: string;
    attachment?: MessageAttachment;
    clientMsgId?: string;
  }): Promise<{ saved: StoredMessage; duplicate: boolean }> {
    const conversationKey =
      input.scope === "room"
        ? `room:${input.roomId}`
        : getDmConversationKey(input.senderId, input.recipientId!);

    const id = generateUlid();

    const insertRes = await this.pool.query<MessageRow>(
      `INSERT INTO messages (
        id, conversation_key, scope, room_id, sender_id, sender_username, recipient_id, body, attachment, client_msg_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      ON CONFLICT (sender_id, client_msg_id) WHERE client_msg_id IS NOT NULL DO NOTHING
      RETURNING id, conversation_key, scope, room_id, sender_id, sender_username, recipient_id, body, attachment, created_at`,
      [
        id,
        conversationKey,
        input.scope,
        input.roomId ?? null,
        input.senderId,
        input.senderUsername,
        input.recipientId ?? null,
        input.message,
        input.attachment ? JSON.stringify(input.attachment) : null,
        input.clientMsgId ?? null,
      ]
    );

    if (insertRes.rows[0]) {
      const saved = rowToStoredMessage(insertRes.rows[0], "sent");
      const key = cacheKeyFor(conversationKey);

      await this.redis
        .pipeline()
        .lpushx(key, JSON.stringify(saved))
        .ltrim(key, 0, CACHE_MAX_ITEMS - 1)
        .expire(key, CACHE_TTL_SECONDS)
        .exec();

      return { saved, duplicate: false };
    }

    const existingRes = await this.pool.query<MessageRow>(
      `SELECT id, conversation_key, scope, room_id, sender_id, sender_username, recipient_id, body, attachment, created_at
       FROM messages
       WHERE sender_id = $1 AND client_msg_id = $2
       LIMIT 1`,
      [input.senderId, input.clientMsgId]
    );

    const existing = existingRes.rows[0];
    if (!existing) {
      throw new Error("Failed to insert or retrieve idempotent message");
    }

    return {
      saved: rowToStoredMessage(existing, "sent"),
      duplicate: true,
    };
  }

  async getHistory(
    conversationKey: string,
    cursor?: string,
    limit = 30
  ): Promise<HistoryPage> {
    const safeLimit = Math.min(Math.max(limit, 1), 50);

    if (!cursor) {
      const key = cacheKeyFor(conversationKey);
      const cachedRaw = await this.redis.lrange(key, 0, safeLimit);

      if (cachedRaw.length > 0) {
        const hasMore = cachedRaw.length > safeLimit;
        const pageSlice = cachedRaw.slice(0, safeLimit);
        const parsed = pageSlice
          .map((item) => JSON.parse(item) as StoredMessage)
          .reverse();

        const enriched = await this.enrichReceipts(parsed);
        return {
          messages: enriched,
          hasMore,
          nextCursor: hasMore && enriched[0] ? enriched[0].id : null,
          source: "redis-cache",
        };
      }

      const warmRes = await this.pool.query<MessageRow>(
        `SELECT id, conversation_key, scope, room_id, sender_id, sender_username, recipient_id, body, attachment, created_at
         FROM messages
         WHERE conversation_key = $1
         ORDER BY id DESC
         LIMIT $2`,
        [conversationKey, CACHE_MAX_ITEMS]
      );

      if (warmRes.rows.length > 0) {
        const serializedNewestFirst = warmRes.rows.map((r) =>
          JSON.stringify(rowToStoredMessage(r, "sent"))
        );
        await this.redis
          .pipeline()
          .del(key)
          .rpush(key, ...serializedNewestFirst)
          .expire(key, CACHE_TTL_SECONDS)
          .exec();
      }

      const hasMore = warmRes.rows.length > safeLimit;
      const pageRows = warmRes.rows.slice(0, safeLimit).reverse();
      const enriched = await this.enrichReceipts(
        pageRows.map((r) => rowToStoredMessage(r, "sent"))
      );

      return {
        messages: enriched,
        hasMore,
        nextCursor: hasMore && enriched[0] ? enriched[0].id : null,
        source: "postgres",
      };
    }

    const dbRes = await this.pool.query<MessageRow>(
      `SELECT id, conversation_key, scope, room_id, sender_id, sender_username, recipient_id, body, attachment, created_at
       FROM messages
       WHERE conversation_key = $1 AND id < $2
       ORDER BY id DESC
       LIMIT $3`,
      [conversationKey, cursor, safeLimit + 1]
    );

    const hasMore = dbRes.rows.length > safeLimit;
    const pageRows = dbRes.rows.slice(0, safeLimit).reverse();
    const enriched = await this.enrichReceipts(
      pageRows.map((r) => rowToStoredMessage(r, "sent"))
    );

    return {
      messages: enriched,
      hasMore,
      nextCursor: hasMore && enriched[0] ? enriched[0].id : null,
      source: "postgres",
    };
  }

  async listDmConversationsForUser(
    userId: string
  ): Promise<DmConversationSummary[]> {
    const res = await this.pool.query<{
      peer_id: string;
      peer_username: string;
      peer_display_name: string | null;
      created_at: Date;
      body: string;
      has_attachment: boolean;
    }>(
      `SELECT DISTINCT ON (peer_id)
         peer.id AS peer_id,
         peer.username AS peer_username,
         peer.display_name AS peer_display_name,
         m.created_at,
         m.body,
         (m.attachment IS NOT NULL) AS has_attachment
       FROM (
         SELECT
           CASE WHEN sender_id = $1 THEN recipient_id ELSE sender_id END AS peer_id,
           id,
           created_at,
           body,
           attachment
         FROM messages
         WHERE scope = 'dm'
           AND (sender_id = $1 OR recipient_id = $1)
       ) m
       JOIN users peer ON peer.id = m.peer_id
       ORDER BY peer_id, m.id DESC`,
      [userId]
    );

    return res.rows
      .map((r) => ({
        peerUserId: r.peer_id,
        peerUsername: r.peer_username,
        peerDisplayName: r.peer_display_name || r.peer_username,
        lastMessageAt: r.created_at.toISOString(),
        lastMessagePreview: r.body || (r.has_attachment ? "Sent an image" : ""),
      }))
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  }

  async recordReceipts(
    actorUserId: string,
    rawMessageIds: string[],
    status: "delivered" | "read"
  ): Promise<ReceiptUpdateNotification[]> {
    const ids = Array.from(new Set(rawMessageIds)).slice(0, 100);
    if (ids.length === 0) {
      return [];
    }

    const updatedRes = await this.pool.query<{
      message_id: string;
      conversation_key: string;
      scope: "room" | "dm";
      room_id: string | null;
      sender_id: string;
      recipient_id: string | null;
      status: "delivered" | "read";
    }>(
      `WITH target_msgs AS (
         SELECT id, conversation_key, scope, room_id, sender_id, recipient_id
         FROM messages
         WHERE id = ANY($1)
           AND sender_id <> $2
           AND (scope = 'room' OR recipient_id = $2)
       ),
       upserted AS (
         INSERT INTO message_receipts (message_id, user_id, status, updated_at)
         SELECT id, $2, $3, NOW() FROM target_msgs
         ON CONFLICT (message_id, user_id) DO UPDATE
         SET status = CASE
           WHEN message_receipts.status = 'read' THEN 'read'
           ELSE EXCLUDED.status
         END,
         updated_at = NOW()
         WHERE message_receipts.status IS DISTINCT FROM 'read'
           AND (message_receipts.status IS DISTINCT FROM EXCLUDED.status)
         RETURNING message_id, status
       )
       SELECT u.message_id, t.conversation_key, t.scope, t.room_id, t.sender_id, t.recipient_id, u.status
       FROM upserted u
       JOIN target_msgs t ON t.id = u.message_id`,
      [ids, actorUserId, status]
    );

    if (updatedRes.rows.length === 0) {
      return [];
    }

    const grouped = new Map<string, ReceiptUpdateNotification>();
    for (const row of updatedRes.rows) {
      const groupKey = `${row.conversation_key}:${row.sender_id}:${row.status}`;
      const existing = grouped.get(groupKey);
      if (existing) {
        existing.messageIds.push(row.message_id);
      } else {
        grouped.set(groupKey, {
          conversationKey: row.conversation_key,
          scope: row.scope,
          roomId: row.room_id,
          senderId: row.sender_id,
          recipientId: row.recipient_id,
          messageIds: [row.message_id],
          status: row.status,
        });
      }
    }

    return Array.from(grouped.values());
  }

  private async enrichReceipts(
    messages: StoredMessage[]
  ): Promise<StoredMessage[]> {
    if (messages.length === 0) {
      return messages;
    }

    const ids = messages.map((m) => m.id);
    const res = await this.pool.query<{
      message_id: string;
      status: "delivered" | "read";
    }>(
      `SELECT message_id,
              CASE WHEN BOOL_OR(status = 'read') THEN 'read' ELSE 'delivered' END AS status
       FROM message_receipts
       WHERE message_id = ANY($1)
       GROUP BY message_id`,
      [ids]
    );

    const statusById = new Map(res.rows.map((r) => [r.message_id, r.status]));
    return messages.map((m) => ({
      ...m,
      receiptStatus: statusById.get(m.id) ?? "sent",
    }));
  }
}
