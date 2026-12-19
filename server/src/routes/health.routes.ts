import type { FastifyInstance } from "fastify";

/** Registers node healthcheck endpoint. */
export function registerHealthRoutes(app: FastifyInstance, port: number): void {
  app.get("/healthcheck", () => {
    return {
      status: "ok",
      port,
    };
  });
}
