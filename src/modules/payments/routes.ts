import type { FastifyInstance } from "fastify";
import { requireAuth, getAuthUser } from "../../middleware/auth.js";
import { db } from "../../db/index.js";
import { paymentMethods } from "../../db/schema/index.js";
import { eq, desc } from "drizzle-orm";

export async function registerPaymentsRoutes(app: FastifyInstance) {
  app.get("/payments/methods", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    const items = await db.query.paymentMethods.findMany({ where: eq(paymentMethods.userId, auth.userId), orderBy: [desc(paymentMethods.createdAt)] });
    return reply.send({ items });
  });
}
