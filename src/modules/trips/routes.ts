import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db, sql, queryRows } from "../../db/index.js";
import { trips, tripStatusHistory } from "../../db/schema/index.js";
import { eq, and, desc, lt } from "drizzle-orm";
import { requireAuth, getAuthUser } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/permissions.js";
import { calculatePriceCents, canTransition } from "./service.js";

const createTripSchema = z.object({
  origin: z.object({ address: z.string().min(3), lat: z.number(), lng: z.number() }),
  destination: z.object({ address: z.string().min(3), lat: z.number(), lng: z.number() }),
  category: z.string().default("ultra"),
  distanceMeters: z.number().int().positive().optional(),
  durationSeconds: z.number().int().positive().optional(),
  routePolyline: z.string().optional(),
  paymentMethodId: z.string().uuid().optional().nullable(),
});

export async function registerTripsRoutes(app: FastifyInstance) {
  app.get("/trips", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    const q = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().optional() }).safeParse(request.query);
    const { limit, cursor } = q.success ? q.data : { limit: 20, cursor: undefined };
    const where = cursor
      ? and(eq(trips.userId, auth.userId), lt(trips.requestedAt, new Date(cursor)))
      : eq(trips.userId, auth.userId);
    const rows = await db.query.trips.findMany({
      where,
      orderBy: [desc(trips.requestedAt)],
      limit: limit + 1,
    });
    const items = rows.slice(0, limit);
    const nextCursor = rows.length > limit ? items[items.length - 1].requestedAt.toISOString() : null;
    return reply.send({ items, nextCursor });
  });

  app.get("/trips/:id", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const trip = await db.query.trips.findFirst({ where: and(eq(trips.id, id), eq(trips.userId, auth.userId)) });
    if (!trip) return reply.status(404).send({ error: "Viagem não encontrada" });
    const history = await db.query.tripStatusHistory.findMany({ where: eq(tripStatusHistory.tripId, id), orderBy: [desc(tripStatusHistory.createdAt)] });
    return reply.send({ ...trip, statusHistory: history });
  });

  app.post("/trips", { preHandler: [requireAuth, requirePermission("passenger:request_trip")] }, async (request, reply) => {
    const { userId } = getAuthUser(request);
    const parsed = z.object({
      quoteId: z.string().uuid(),
      originAddress: z.string().trim().min(3).max(500),
      destinationAddress: z.string().trim().min(3).max(500),
      paymentMethod: z.enum(["pix", "cash"]),
    }).safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: "Cotação e endereços obrigatórios" });
    const b = parsed.data;
    // Consume the quote and create the trip in one database statement.
    const rows = await queryRows(sql`WITH quote AS (
      UPDATE trip_quotes SET consumed_at = now()
      WHERE id = ${b.quoteId} AND user_id = ${userId} AND consumed_at IS NULL AND expires_at > now()
      RETURNING *
    ) INSERT INTO trips
      (user_id, status, origin_address, origin_lat, origin_lng, destination_address,
       destination_lat, destination_lng, category, distance_meters, duration_seconds, price_cents, metadata)
      SELECT user_id, 'searching_driver', ${b.originAddress}, origin_lat, origin_lng,
        ${b.destinationAddress}, destination_lat, destination_lng, category, distance_meters,
        duration_seconds, price_cents, jsonb_build_object('paymentMethod', ${b.paymentMethod}::text)
      FROM quote RETURNING id`);
    if (!rows.length) return reply.status(409).send({ error: "Cotação expirada ou já utilizada. Confirme a rota novamente." });
    const id = String(rows[0].id);
    await db.insert(tripStatusHistory).values({ tripId: id, status: "searching_driver", note: "Viagem solicitada" });
    const trip = await db.query.trips.findFirst({ where: eq(trips.id, id) });
    return reply.status(201).send(trip);
  });

  app.post("/trips/:id/cancel", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const trip = await db.query.trips.findFirst({ where: and(eq(trips.id, id), eq(trips.userId, auth.userId)) });
    if (!trip) return reply.status(404).send({ error: "Viagem não encontrada" });
    if (!canTransition(trip.status, "cancelled")) {
      return reply.status(409).send({ error: "Não é possível cancelar esta viagem no status atual" });
    }
    const [updated] = await db.update(trips).set({ status: "cancelled", cancelledAt: new Date() }).where(eq(trips.id, id)).returning();
    await db.insert(tripStatusHistory).values({ tripId: id, status: "cancelled", note: "Cancelada pelo passageiro" });
    return reply.send(updated);
  });

  // demo progression endpoint (development only) to simulate states
  app.post("/trips/:id/demo-advance", { preHandler: requireAuth }, async (request, reply) => {
    if (process.env.NODE_ENV === "production") return reply.status(403).send({ error: "Indisponível em produção" });
    const auth = getAuthUser(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const trip = await db.query.trips.findFirst({ where: and(eq(trips.id, id), eq(trips.userId, auth.userId)) });
    if (!trip) return reply.status(404).send({ error: "Viagem não encontrada" });
    const order = ["searching_driver", "driver_found", "driver_en_route", "in_progress", "completed"] as const;
    const idx = order.indexOf(trip.status as any);
    const next = idx >= 0 && idx < order.length - 1 ? order[idx + 1] : null;
    if (!next) return reply.status(409).send({ error: "Viagem não pode avançar" });
    const patch: any = { status: next };
    if (next === "driver_found") { patch.driverName = "Carlos (DEMO)"; patch.driverVehicle = "Honda Civic Preto"; patch.driverPlate = "ABC1D23"; }
    if (next === "completed") patch.completedAt = new Date();
    const [updated] = await db.update(trips).set(patch).where(eq(trips.id, id)).returning();
    await db.insert(tripStatusHistory).values({ tripId: id, status: next, note: `Status atualizado (demo): ${next}` });
    return reply.send(updated);
  });
}
