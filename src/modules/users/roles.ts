import { randomUUID } from "node:crypto";
import { and } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { driverProfiles, passengerProfiles, profiles, users, userRoles, vehicles, driverVehicles } from "../../db/schema/index.js";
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
  app.patch("/me/driver/vehicle", { preHandler: requireAuth }, async (request, reply) => {
    const body = z.object({
      vehicleModel: z.string().trim().min(2).max(100),
      vehiclePlate: z.string().trim().toUpperCase().regex(/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/),
    }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "Informe modelo e placa válidos" });
    const { userId } = getAuthUser(request);
    const driver = await db.query.driverProfiles.findFirst({ where: eq(driverProfiles.userId, userId) });
    if (!driver || driver.archivedAt) return reply.status(404).send({ error: "Perfil de motorista não encontrado" });
    const existing = await db.query.vehicles.findFirst({ where: eq(vehicles.plate, body.data.vehiclePlate) });
    if (existing) {
      const link = await db.select().from(driverVehicles).where(and(eq(driverVehicles.driverId, userId), eq(driverVehicles.vehicleId, existing.id)));
      if (existing.archivedAt || !link.length) return reply.status(409).send({ error: "Placa já cadastrada. Solicite o vínculo à central." });
    }
    const vehicleId = existing?.id ?? randomUUID();
    if (!existing) {
      await db.batch([
        db.insert(vehicles).values({ id: vehicleId, plate: body.data.vehiclePlate, model: body.data.vehicleModel }),
        db.insert(driverVehicles).values({ driverId: userId, vehicleId }),
        db.update(driverProfiles).set({ ...body.data, updatedAt: new Date() }).where(eq(driverProfiles.userId, userId)),
      ]);
    } else {
      await db.update(driverProfiles).set({ vehicleModel: existing.model, vehiclePlate: existing.plate, updatedAt: new Date() })
        .where(eq(driverProfiles.userId, userId));
    }
    return { vehicleModel: existing?.model ?? body.data.vehicleModel, vehiclePlate: body.data.vehiclePlate };
  });
  for (const role of ["passenger", "driver"] as const) {
    app.post("/me/" + role, { preHandler: requireAuth }, async (request, reply) => {
      const parsed = registration.safeParse(request.body ?? {});
      if (!parsed.success) return reply.status(400).send({ error: "Nome inválido" });
      const { userId } = getAuthUser(request);
      const existingProfile = role === "driver"
        ? await db.query.driverProfiles.findFirst({ where: eq(driverProfiles.userId, userId) })
        : await db.query.passengerProfiles.findFirst({ where: eq(passengerProfiles.userId, userId) });
      if (existingProfile?.archivedAt) return reply.status(403).send({ error: "Cadastro arquivado. Entre em contato com o suporte." });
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
      await db.update(profiles).set({
        ...(name ? { fullName: name } : {}),
        ...(identity.imageUrl ? { avatarUrl: identity.imageUrl } : {}),
        updatedAt: new Date(),
      }).where(eq(profiles.userId, userId));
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
