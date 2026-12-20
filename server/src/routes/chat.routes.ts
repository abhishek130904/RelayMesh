import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  extractBearerToken,
  verifyAuthToken,
  type AuthUser,
} from "../lib/auth.js";
import {
  getDmConversationKey,
  type MessageService,
} from "../services/message.service.js";
import { sanitizeRoomId } from "../services/room.service.js";
import type { UserService } from "../services/user.service.js";

function authenticateRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  jwtSecret: string
): AuthUser | null {
  const token = extractBearerToken(request.headers.authorization);
  const user = verifyAuthToken(token, jwtSecret);
  if (!user) {
    void reply
      .code(401)
      .send({ code: "UNAUTHORIZED", error: "Authentication required." });
    return null;
  }
  return user;
}

export function registerChatRoutes(
  app: FastifyInstance,
  deps: {
    users: UserService;
    messages: MessageService;
    jwtSecret: string;
    port: number;
  }
): void {
  const { users, messages, jwtSecret, port } = deps;

  app.get("/users", async (request, reply) => {
    const authUser = authenticateRequest(request, reply, jwtSecret);
    if (!authUser) {
      return;
    }
    const query = request.query as { q?: string } | undefined;
    const list = await users.searchDirectory(query?.q ?? "", authUser.userId);
    return { users: list };
  });

  app.get("/conversations", async (request, reply) => {
    const authUser = authenticateRequest(request, reply, jwtSecret);
    if (!authUser) {
      return;
    }
    const dms = await messages.listDmConversationsForUser(authUser.userId);
    return { dms };
  });

  app.get("/conversations/:scope/:targetId/messages", async (request, reply) => {
    const authUser = authenticateRequest(request, reply, jwtSecret);
    if (!authUser) {
      return;
    }

    const start = performance.now();
    const params = request.params as { scope?: string; targetId?: string };
    const query = request.query as { cursor?: string; limit?: string };

    const limit = query.limit ? parseInt(query.limit, 10) : 30;
    const cursor = query.cursor?.trim() || undefined;

    if (params.scope === "room") {
      const roomId = sanitizeRoomId(params.targetId);
      if (!roomId) {
        return reply
          .code(400)
          .send({ code: "INVALID_ROOM", error: "Invalid roomId." });
      }
      const page = await messages.getHistory(
        `room:${roomId}`,
        cursor,
        Number.isFinite(limit) ? limit : 30
      );
      const latencyMs = Number((performance.now() - start).toFixed(1));
      return reply
        .header("X-Cache-Status", page.source)
        .header("X-Node-Port", String(port))
        .header("X-Latency-Ms", String(latencyMs))
        .send({ ...page, latencyMs, port });
    }

    if (params.scope === "dm") {
      const peerId = params.targetId?.trim();
      if (!peerId) {
        return reply
          .code(400)
          .send({ code: "INVALID_PEER", error: "Invalid peer userId." });
      }
      const conversationKey = getDmConversationKey(authUser.userId, peerId);
      const page = await messages.getHistory(
        conversationKey,
        cursor,
        Number.isFinite(limit) ? limit : 30
      );
      const latencyMs = Number((performance.now() - start).toFixed(1));
      return reply
        .header("X-Cache-Status", page.source)
        .header("X-Node-Port", String(port))
        .header("X-Latency-Ms", String(latencyMs))
        .send({ ...page, latencyMs, port });
    }

    return reply
      .code(400)
      .send({ code: "INVALID_SCOPE", error: "Scope must be 'room' or 'dm'." });
  });
}
