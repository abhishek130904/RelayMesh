import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Redis } from "ioredis";
import type { Pool } from "pg";
import type { S3Config } from "../src/lib/s3-presign.js";
import { generateUlid } from "../src/lib/ulid.js";
import {
  getDmConversationKey,
  MessageService,
} from "../src/services/message.service.js";
import { sanitizeAttachment } from "../src/socket/handlers.js";

interface FakeMsgRow {
  id: string;
  conversation_key: string;
  scope: "room" | "dm";
  room_id: string | null;
  sender_id: string;
  sender_username: string;
  recipient_id: string | null;
  body: string;
  attachment: null;
  client_msg_id: string | null;
  created_at: Date;
}

function createMockMessaging() {
  const rows: FakeMsgRow[] = [];
  const cache = new Map<string, string[]>();
  const lastReceiptParams: unknown[][] = [];

  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      const text = sql.replace(/\s+/g, " ").trim();

      if (text.startsWith("INSERT INTO messages")) {
        const [
          id,
          conversation_key,
          scope,
          room_id,
          sender_id,
          sender_username,
          recipient_id,
          body,
          _attachment,
          client_msg_id,
        ] = params as [
          string,
          string,
          "room" | "dm",
          string | null,
          string,
          string,
          string | null,
          string,
          string | null,
          string | null,
        ];

        if (
          client_msg_id &&
          rows.some(
            (r) => r.sender_id === sender_id && r.client_msg_id === client_msg_id
          )
        ) {
          return { rows: [], rowCount: 0 };
        }

        const row: FakeMsgRow = {
          id,
          conversation_key,
          scope,
          room_id,
          sender_id,
          sender_username,
          recipient_id,
          body,
          attachment: null,
          client_msg_id,
          created_at: new Date(),
        };
        rows.push(row);
        return { rows: [row], rowCount: 1 };
      }

      if (text.includes("WHERE sender_id = $1 AND client_msg_id = $2")) {
        const [senderId, clientMsgId] = params as [string, string];
        const found = rows.find(
          (r) => r.sender_id === senderId && r.client_msg_id === clientMsgId
        );
        return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
      }

      if (text.includes("WHERE conversation_key = $1 AND id < $2")) {
        const [convKey, cursor, limit] = params as [string, string, number];
        const filtered = rows
          .filter((r) => r.conversation_key === convKey && r.id < cursor)
          .sort((a, b) => b.id.localeCompare(a.id))
          .slice(0, limit);
        return { rows: filtered, rowCount: filtered.length };
      }

      if (text.includes("WHERE conversation_key = $1 ORDER BY id DESC")) {
        const [convKey, limit] = params as [string, number];
        const filtered = rows
          .filter((r) => r.conversation_key === convKey)
          .sort((a, b) => b.id.localeCompare(a.id))
          .slice(0, limit);
        return { rows: filtered, rowCount: filtered.length };
      }

      if (text.includes("FROM message_receipts")) {
        return { rows: [], rowCount: 0 };
      }

      if (text.includes("WITH target_msgs AS")) {
        lastReceiptParams.push(params);
        return { rows: [], rowCount: 0 };
      }

      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const redis = {
    async lrange(key: string, start: number, stop: number) {
      return (cache.get(key) ?? []).slice(start, stop + 1);
    },
    pipeline() {
      const ops: Array<() => void> = [];
      const api = {
        lpushx(key: string, val: string) {
          ops.push(() => {
            if (cache.has(key)) cache.get(key)!.unshift(val);
          });
          return api;
        },
        ltrim(key: string, start: number, stop: number) {
          ops.push(() => {
            const list = cache.get(key);
            if (list) cache.set(key, list.slice(start, stop + 1));
          });
          return api;
        },
        del(key: string) {
          ops.push(() => cache.delete(key));
          return api;
        },
        rpush(key: string, ...vals: string[]) {
          ops.push(() => {
            const list = cache.get(key) ?? [];
            list.push(...vals);
            cache.set(key, list);
          });
          return api;
        },
        expire() {
          return api;
        },
        async exec() {
          for (const op of ops) op();
          return [];
        },
      };
      return api;
    },
  } as unknown as Redis;

  return { service: new MessageService(pool, redis), rows, lastReceiptParams };
}

describe("MessageService", () => {
  it("deduplicates repeated clientMsgId sends for the same sender", async () => {
    const { service, rows } = createMockMessaging();

    const first = await service.saveMessage({
      scope: "room",
      roomId: "general",
      senderId: "u-1",
      senderUsername: "alice",
      message: "hello",
      clientMsgId: "idem-1",
    });
    const retry = await service.saveMessage({
      scope: "room",
      roomId: "general",
      senderId: "u-1",
      senderUsername: "alice",
      message: "hello",
      clientMsgId: "idem-1",
    });

    assert.equal(first.duplicate, false);
    assert.equal(retry.duplicate, true);
    assert.equal(retry.saved.id, first.saved.id);
    assert.equal(rows.length, 1);
  });

  it("paginates monotonically ordered ULID history using cursors", async () => {
    const { service } = createMockMessaging();

    const ids: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const { saved } = await service.saveMessage({
        scope: "room",
        roomId: "general",
        senderId: "u-1",
        senderUsername: "alice",
        message: `msg-${i}`,
      });
      ids.push(saved.id);
    }

    assert.ok(ids[0]! < ids[4]!);

    const page1 = await service.getHistory("room:general", undefined, 2);
    assert.equal(page1.source, "postgres");
    assert.equal(page1.hasMore, true);
    assert.deepEqual(
      page1.messages.map((m) => m.message),
      ["msg-4", "msg-5"]
    );

    const warmHit = await service.getHistory("room:general", undefined, 2);
    assert.equal(warmHit.source, "redis-cache");

    const page2 = await service.getHistory(
      "room:general",
      page1.nextCursor ?? undefined,
      2
    );
    assert.equal(page2.hasMore, true);
    assert.deepEqual(
      page2.messages.map((m) => m.message),
      ["msg-2", "msg-3"]
    );

    const page3 = await service.getHistory(
      "room:general",
      page2.nextCursor ?? undefined,
      2
    );
    assert.equal(page3.hasMore, false);
    assert.deepEqual(
      page3.messages.map((m) => m.message),
      ["msg-1"]
    );
  });

  it("computes symmetric DM keys and generates sortable ULIDs", () => {
    assert.equal(
      getDmConversationKey("user-b", "user-a"),
      getDmConversationKey("user-a", "user-b")
    );
    const a = generateUlid();
    const b = generateUlid();
    assert.ok(b > a);
  });

  it("passes authenticated actorUserId to DM receipt scoping query", async () => {
    const { service, lastReceiptParams } = createMockMessaging();
    await service.recordReceipts("bob", ["id-1", "id-2"], "read");
    assert.deepEqual(lastReceiptParams[0], [["id-1", "id-2"], "bob", "read"]);
  });
});

describe("attachment upload authorization", () => {
  const s3: S3Config = {
    endpoint: "http://localhost:9000",
    publicBaseUrl: "http://localhost:9000/relaychat",
    region: "us-east-1",
    bucket: "relaychat",
    accessKeyId: "minioadmin",
    secretAccessKey: "minioadmin",
  };

  it("allows only valid images scoped to the authenticated user's prefix", () => {
    const valid = sanitizeAttachment(
      {
        key: "uploads/user-1/01ABC.png",
        url: "http://localhost:9000/relaychat/uploads/user-1/01ABC.png",
        contentType: "image/png",
        filename: "pic.png",
        sizeBytes: 2048,
      },
      "user-1",
      s3
    );
    assert.ok(valid);

    // Cross-user key must be rejected
    assert.equal(
      sanitizeAttachment(
        {
          key: "uploads/user-2/01ABC.png",
          url: "http://localhost:9000/relaychat/uploads/user-2/01ABC.png",
          contentType: "image/png",
          filename: "pic.png",
          sizeBytes: 2048,
        },
        "user-1",
        s3
      ),
      null
    );

    // Path traversal must be rejected
    assert.equal(
      sanitizeAttachment(
        {
          key: "uploads/user-1/../user-2/01ABC.png",
          url: "http://localhost:9000/relaychat/uploads/user-1/../user-2/01ABC.png",
          contentType: "image/png",
          filename: "pic.png",
          sizeBytes: 2048,
        },
        "user-1",
        s3
      ),
      null
    );

    // Disallowed MIME type and oversized payloads must be rejected
    assert.equal(
      sanitizeAttachment(
        {
          key: "uploads/user-1/01ABC.svg",
          url: "http://localhost:9000/relaychat/uploads/user-1/01ABC.svg",
          contentType: "image/svg+xml",
          filename: "xss.svg",
          sizeBytes: 512,
        },
        "user-1",
        s3
      ),
      null
    );
    assert.equal(
      sanitizeAttachment(
        {
          key: "uploads/user-1/01ABC.png",
          url: "http://localhost:9000/relaychat/uploads/user-1/01ABC.png",
          contentType: "image/png",
          filename: "huge.png",
          sizeBytes: 10 * 1024 * 1024,
        },
        "user-1",
        s3
      ),
      null
    );
  });
});
