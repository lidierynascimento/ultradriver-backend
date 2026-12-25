import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { registerRoutes } from "./modules/routes.js";

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: process.env.NODE_ENV === "production" ? "info" : "debug",
      redact: ["req.headers.authorization", 'req.headers["cf-access-jwt-assertion"]', "body.password", "body.token"],
    },
  });

  // Accept a comma-separated allowlist for the site and admin panel.
  const configuredOrigins = (process.env.CORS_ORIGIN ?? "").split(",")
    .map(origin => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);
  await app.register(cors, {
    origin: configuredOrigins.length ? configuredOrigins : process.env.NODE_ENV !== "production",
    credentials: true,
  });
  await app.register(rateLimit, { max: 100, timeWindow: "1 minute" });

  app.setErrorHandler((error: unknown, request, reply) => {
    request.log.error({ err: error }, "request error");
    const err = error as any;
    const status = err?.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    const message = status < 500 ? (err?.message || "Erro na requisição") : "Erro interno do servidor";
    reply.status(status).send({ error: message });
  });

  await registerRoutes(app);
  return app;
}
