import type { FastifyInstance } from "fastify";
import { and, avg, count, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/index.js";
import { driverProfiles, driverKycEvents, driverAvailability, adminAudit, tripRatings, trips } from "../../db/schema/index.js";
import { authorizeAdmin } from "./admin-session.js";

export async function registerAdminDriverKyc(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>("/admin/driver-kyc/:id", async (req, reply) => {
    if (!await authorizeAdmin(req, reply)) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return reply.code(400).send({ error: "ID inválido." });
    const driver = await db.query.driverProfiles.findFirst({ where: and(eq(driverProfiles.userId, id.data), isNull(driverProfiles.archivedAt)) });
    if (!driver) return reply.code(404).send({ error: "Motorista não encontrado." });
    const [ratings, events, reviews] = await Promise.all([
      db.select({ average: avg(tripRatings.rating), total: count() }).from(tripRatings)
        .innerJoin(trips, eq(trips.id, tripRatings.tripId))
        .where(and(eq(tripRatings.recipientId, id.data), eq(trips.driverUserId, id.data))),
      db.select().from(driverKycEvents).where(eq(driverKycEvents.driverId, id.data)).orderBy(desc(driverKycEvents.createdAt)).limit(50),
      db.select({ id: tripRatings.id, rating: tripRatings.rating, comment: tripRatings.comment, createdAt: tripRatings.createdAt })
        .from(tripRatings).innerJoin(trips, eq(trips.id, tripRatings.tripId))
        .where(and(eq(tripRatings.recipientId, id.data), eq(trips.driverUserId, id.data)))
        .orderBy(desc(tripRatings.createdAt)).limit(20),
    ]);
    return { reviews, rating: { average: ratings[0]?.average ? Number(ratings[0].average) : null, total: ratings[0]?.total ?? 0 }, events };
  });
  app.post<{ Params: { id: string } }>("/admin/driver-kyc/:id", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const body = z.object({ action: z.enum(["enable", "suspend", "warn"]), reason: z.string().trim().min(5).max(1000), confirmed: z.literal(true) }).safeParse(req.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: "Informe a ação e a justificativa." });
    const protectedRoles = await db.query.userRoles.findMany({ where: (t, { and, eq }) => and(eq(t.userId, id.data), eq(t.roleCode, "admin")) });
    if (protectedRoles.length) return reply.code(403).send({ error: "Conta administrativa protegida." });
    const driver = await db.query.driverProfiles.findFirst({ where: and(eq(driverProfiles.userId, id.data), isNull(driverProfiles.archivedAt)) });
    if (!driver) return reply.code(404).send({ error: "Motorista não encontrado." });
    const { action, reason } = body.data;
    const statements = [
      db.insert(driverKycEvents).values({ driverId: id.data, actorId: admin.id, action, reason }),
      db.insert(adminAudit).values({ actorId: admin.id, targetId: id.data, action: "driver.kyc." + action }),
    ];
    if (action === "warn") await db.batch([statements[0], statements[1]]);
    else if (action === "suspend") await db.batch([
      statements[0], statements[1],
      db.update(driverProfiles).set({ approval: "suspended", updatedAt: new Date() }).where(eq(driverProfiles.userId, id.data)),
      db.delete(driverAvailability).where(eq(driverAvailability.userId, id.data)),
    ]);
    else await db.batch([
      statements[0], statements[1],
      db.update(driverProfiles).set({ approval: "approved", updatedAt: new Date() }).where(eq(driverProfiles.userId, id.data)),
    ]);
    return { ok: true };
  });
}
