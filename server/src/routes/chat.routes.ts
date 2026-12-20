import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { verifyAuthToken, type AuthUser } from "../lib/auth.js";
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
  const authHeader = request.headers.authorization;
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7)
    : undefined;
  const user = verifyAuthToken(token, jwtSecret);
  if (!user) {
    void reply.code(401).send({ error: "Unauthorized" });
    return null;
  }
  return user;
}

/** Registers authenticated REST endpoints for user directory and message history. */
export function registerChatRoutes(
  app: FastifyInstance,
  deps: {
    users: UserService;
    messages: MessageService;
    jwtSecret: string;
  }
): void {
  const { users, messages, jwtSecret } = deps;

  app.get("/users", async (request, reply) => {
    const authUser = authenticateRequest(request, reply, jwtSecret);
    if (!authUser) {
      return;
    }
    const list = await users.listUsers();
    return { users: list };
  });

  app.get("/conversations/:scope/:targetId/messages", async (request, reply) => {
    const authUser = authenticateRequest(request, reply, jwtSecret);
    if (!authUser) {
      return;
    }

    const params = request.params as { scope?: string; targetId?: string };
    const query = request.query as { cursor?: string; limit?: string };

    const limit = query.limit ? parseInt(query.limit, 10) : 30;
    const cursor = query.cursor?.trim() || undefined;

    if (params.scope === "room") {
      const roomId = sanitizeRoomId(params.targetId);
      if (!roomId) {
        return reply.code(400).send({ error: "Invalid roomId" });
      }
      return messages.getHistory(
        `room:${roomId}`,
        cursor,
        Number.isFinite(limit) ? limit : 30
      );
    }

    if (params.scope === "dm") {
      const peerId = params.targetId?.trim();
      if (!peerId) {
        return reply.code(400).send({ error: "Invalid peer userId" });
      }
      const conversationKey = getDmConversationKey(authUser.userId, peerId);
      return messages.getHistory(
        conversationKey,
        cursor,
        Number.isFinite(limit) ? limit : 30
      );
    }

    return reply.code(400).send({ error: "Scope must be 'room' or 'dm'" });
  });
}
