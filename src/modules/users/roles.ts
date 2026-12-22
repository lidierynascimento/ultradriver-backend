import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { driverProfiles, passengerProfiles, profiles, users, userRoles } from "../../db/schema/index.js";
import { clerkClient, getAuthUser, requireAuth } from "../../middleware/auth.js";

import { getAccess } from "../../middleware/permissions.js";

const registration = z.object({ fullName: z.string().trim().min(2).max(150).optional() });

export async function registerRoleRoutes(app: FastifyInstance) {
  app.get("/me/permissions", { preHandler: requireAuth }, async (request) => {
    return getAccess(getAuthUser(request).userId);
  });
  app.get("/me/roles", { preHandler: requireAuth }, async (request) => {
    const { userId } = getAuthUser(request);
    const [passenger, driver] = await Promise.all([
      db.query.passengerProfiles.findFirst({ where: eq(passengerProfiles.userId, userId) }),
      db.query.driverProfiles.findFirst({ where: eq(driverProfiles.userId, userId) }),
    ]);
    return { passenger: !!passenger, driver: driver ? { approval: driver.approval, vehicleModel: driver.vehicleModel, vehiclePlate: driver.vehiclePlate } : null };
  });
  for (const role of ["passenger", "driver"] as const) {
    app.post("/me/" + role, { preHandler: requireAuth }, async (request, reply) => {
      const parsed = registration.safeParse(request.body ?? {});
      if (!parsed.success) return reply.status(400).send({ error: "Nome inválido" });
      const { userId } = getAuthUser(request);
      if (!clerkClient) return reply.status(503).send({ error: "Clerk não configurado" });
      const { clerkUserId } = getAuthUser(request);
      let identity;
      try {
        identity = await clerkClient.users.getUser(clerkUserId);
      } catch {
        return reply.status(503).send({ error: "Não foi possível sincronizar com o Clerk" });
      }
      const primary = identity.emailAddresses.find(e => e.id === identity.primaryEmailAddressId);
      const email = primary?.verification?.status === "verified" ? primary.emailAddress : null;
      if (email) await db.update(users).set({ email, updatedAt: new Date() }).where(eq(users.id, userId));
      const name = [identity.firstName, identity.lastName].filter(Boolean).join(" ") || parsed.data.fullName;
      if (name) await db.update(profiles).set({ fullName: name, updatedAt: new Date() }).where(eq(profiles.userId, userId));
      if (role === "passenger") {
        await db.insert(passengerProfiles).values({ userId }).onConflictDoNothing();
        await db.insert(userRoles).values({ userId, roleCode: "passenger" }).onConflictDoNothing();
        return { passenger: true };
      }
      // Approval is never accepted from a mobile client.
      await db.insert(driverProfiles).values({ userId }).onConflictDoNothing();
      await db.insert(userRoles).values({ userId, roleCode: "driver" }).onConflictDoNothing();
      const driver = await db.query.driverProfiles.findFirst({ where: eq(driverProfiles.userId, userId) });
      return { driver: { approval: driver!.approval } };
    });
  }
}
