import type { FastifyInstance } from "fastify";
import { createSession, verifyAuthToken } from "../lib/auth.js";

/** Registers session creation and verification HTTP routes. */
export function registerAuthRoutes(
  app: FastifyInstance,
  jwtSecret: string
): void {
  app.post("/auth/session", async (request, reply) => {
    const body = (request.body ?? {}) as { username?: unknown };
    const session = createSession(body.username, jwtSecret);

    if (!session) {
      return reply.code(400).send({
        error: "Username must be between 2 and 24 characters.",
      });
    }

    return session;
  });

  app.get("/auth/session", async (request, reply) => {
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7)
      : undefined;
    const user = verifyAuthToken(token, jwtSecret);

    if (!user) {
      return reply.code(401).send({ error: "Unauthorized" });
    }

    return { user };
  });
}
