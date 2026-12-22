import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/index.js";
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
    const auth = getAuthUser(request);
    const parsed = createTripSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: "Dados inválidos", details: parsed.error.flatten() });
    const b = parsed.data;
    // server calculates price; never trust client price
    const priceCents = calculatePriceCents(b.distanceMeters ?? 5000, b.durationSeconds ?? 900, b.category);
    const [trip] = await db.insert(trips).values({
      userId: auth.userId,
      status: "searching_driver",
      originAddress: b.origin.address,
      originLat: String(b.origin.lat),
      originLng: String(b.origin.lng),
      destinationAddress: b.destination.address,
      destinationLat: String(b.destination.lat),
      destinationLng: String(b.destination.lng),
      category: b.category,
      distanceMeters: b.distanceMeters ?? null,
      durationSeconds: b.durationSeconds ?? null,
      priceCents,
      routePolyline: b.routePolyline ?? null,
      paymentMethodId: b.paymentMethodId ?? null,
      isDemo: process.env.NODE_ENV !== "production",
    }).returning();
    await db.insert(tripStatusHistory).values({ tripId: trip.id, status: "requested", note: "Viagem solicitada" });
    await db.insert(tripStatusHistory).values({ tripId: trip.id, status: "searching_driver", note: "Buscando motorista" });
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
