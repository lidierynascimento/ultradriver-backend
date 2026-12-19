import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/index.js";
import { savedPlaces } from "../../db/schema/index.js";
import { eq, and, desc } from "drizzle-orm";
import { requireAuth, getAuthUser } from "../../middleware/auth.js";

export async function registerSavedPlacesRoutes(app: FastifyInstance) {
  app.get("/saved-places", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    const items = await db.query.savedPlaces.findMany({ where: eq(savedPlaces.userId, auth.userId), orderBy: [desc(savedPlaces.createdAt)] });
    return reply.send({ items });
  });

  app.post("/saved-places", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    const schema = z.object({
      label: z.string().min(1),
      address: z.string().min(3),
      latitude: z.number(),
      longitude: z.number(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: "Dados inválidos", details: parsed.error.flatten() });
    const [row] = await db.insert(savedPlaces).values({
      userId: auth.userId,
      label: parsed.data.label,
      address: parsed.data.address,
      latitude: String(parsed.data.latitude),
      longitude: String(parsed.data.longitude),
    }).returning();
    return reply.status(201).send(row);
  });

  app.delete("/saved-places/:id", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const existing = await db.query.savedPlaces.findFirst({ where: and(eq(savedPlaces.id, id), eq(savedPlaces.userId, auth.userId)) });
    if (!existing) return reply.status(404).send({ error: "Local não encontrado" });
    await db.delete(savedPlaces).where(eq(savedPlaces.id, id));
    return reply.status(204).send();
  });
}
