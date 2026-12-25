import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, ilike, or, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/index.js";
import { users, profiles, userRoles, driverProfiles, passengerProfiles, driverVehicles, vehicles, trips } from "../../db/schema/index.js";
import { authorizeAdmin } from "./admin-session.js";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  search: z.string().trim().max(100).default(""),
});
export async function registerAdminDirectoryRoutes(app: FastifyInstance) {
  app.get<{ Params: { kind: string } }>("/admin/directory/:kind", async (request, reply) => {
    const admin = await authorizeAdmin(request, reply);
    if (!admin) return;
    const kind = request.params.kind;
    if (kind === "trips") {
      const parsed = querySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: "Consulta inválida." });
      const { page, limit, search } = parsed.data;
      const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
      const filter = search ? or(ilike(trips.originAddress, pattern), ilike(trips.destinationAddress, pattern)) : undefined;
      const [totals, data] = await Promise.all([
        db.select({ total: count() }).from(trips).where(filter),
        db.select({ id: trips.id, origin: trips.originAddress, destination: trips.destinationAddress,
          category: trips.category, status: trips.status, distanceMeters: trips.distanceMeters,
          priceCents: trips.priceCents, requestedAt: trips.requestedAt, driverName: trips.driverName,
          passengerName: profiles.fullName }).from(trips).leftJoin(profiles, eq(profiles.userId, trips.userId))
          .where(filter).orderBy(desc(trips.requestedAt), desc(trips.id)).limit(limit).offset((page - 1) * limit),
      ]);
      return { data, pagination: { page, limit, total: totals[0]?.total ?? 0 } };
    }
    if (kind === "all") {
      const parsed = querySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: "Consulta inválida." });
      const { page, limit, search } = parsed.data;
      const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
      const filter = search ? or(ilike(users.email, pattern), ilike(profiles.fullName, pattern)) : undefined;
      const [totals, rows] = await Promise.all([
        db.select({ total: count() }).from(users).leftJoin(profiles, eq(profiles.userId, users.id)).where(filter),
        db.select({ id: users.id, email: users.email, name: profiles.fullName, createdAt: users.createdAt })
          .from(users).leftJoin(profiles, eq(profiles.userId, users.id)).where(filter)
          .orderBy(desc(users.createdAt), desc(users.id)).limit(limit).offset((page - 1) * limit),
      ]);
      const roles = rows.length ? await db.select().from(userRoles).where(inArray(userRoles.userId, rows.map(r => r.id))) : [];
      const total = totals[0]?.total ?? 0;
      return { data: rows.map(r => ({ ...r, status: "registered", vehicleModel: null, vehiclePlate: null,
        roles: roles.filter(role => role.userId === r.id).map(role => role.roleCode) })),
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    }
    if (kind !== "drivers" && kind !== "passengers") return reply.code(404).send({ error: "Tipo inválido." });
    const parsed = querySchema.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: "Consulta inválida." });
    const { page, limit, search } = parsed.data;
    const role = kind === "drivers" ? "driver" : "passenger";
    const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    const filter = and(eq(userRoles.roleCode, role), search ? or(ilike(users.email, pattern), ilike(profiles.fullName, pattern)) : undefined);
    const [totalRows, rows] = await Promise.all([
      db.select({ total: count() }).from(userRoles).innerJoin(users, eq(users.id, userRoles.userId))
        .leftJoin(profiles, eq(profiles.userId, users.id)).where(filter),
      db.select({
        id: users.id, email: users.email, name: profiles.fullName, createdAt: users.createdAt,
        approval: driverProfiles.approval, vehicleModel: driverProfiles.vehicleModel,
        vehiclePlate: driverProfiles.vehiclePlate, passengerId: passengerProfiles.userId,
      }).from(userRoles).innerJoin(users, eq(users.id, userRoles.userId))
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .leftJoin(driverProfiles, eq(driverProfiles.userId, users.id))
        .leftJoin(passengerProfiles, eq(passengerProfiles.userId, users.id))
        .where(filter).orderBy(desc(users.createdAt), desc(users.id)).limit(limit).offset((page - 1) * limit),
    ]);
    const linked = kind === "drivers" && rows.length ? await db.select({
      driverId: driverVehicles.driverId, model: vehicles.model, plate: vehicles.plate,
    }).from(driverVehicles).innerJoin(vehicles, eq(vehicles.id, driverVehicles.vehicleId))
      .where(and(inArray(driverVehicles.driverId, rows.map(r => r.id)), isNull(vehicles.archivedAt))) : [];
    const total = totalRows[0]?.total ?? 0;
    return {
      data: rows.map(row => ({
        id: row.id, email: row.email, name: row.name, createdAt: row.createdAt,
        status: kind === "drivers" ? (row.approval ?? "profile_missing") : (row.passengerId ? "registered" : "profile_missing"),
        vehicleModel: kind === "drivers" ? (linked.find(v => v.driverId === row.id)?.model || null) : null,
        vehiclePlate: kind === "drivers" ? (linked.find(v => v.driverId === row.id)?.plate || null) : null,
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  });
}
