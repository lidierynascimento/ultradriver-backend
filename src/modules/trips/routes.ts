import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db, sql, queryRows } from "../../db/index.js";
import { trips, tripStatusHistory, profiles, tripRatings } from "../../db/schema/index.js";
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
    // End searches with no accepted offer after the search window.
    await queryRows(sql`WITH expired AS (
      UPDATE trips SET status = 'cancelled', cancelled_at = now(),
        metadata = coalesce(metadata, '{}'::jsonb) || '{"cancellation":{"actor":"system","reason":"no_driver"}}'::jsonb
      WHERE id = ${id} AND user_id = ${auth.userId} AND status = 'searching_driver'
        AND requested_at <= now() - interval '5 minutes' RETURNING id
    ) INSERT INTO trip_status_history (trip_id, status, note)
      SELECT id, 'cancelled', 'Nenhum motorista disponível' FROM expired`);
    const trip = await db.query.trips.findFirst({ where: and(eq(trips.id, id), eq(trips.userId, auth.userId)) });
    if (!trip) return reply.status(404).send({ error: "Viagem não encontrada" });
    const history = await db.query.tripStatusHistory.findMany({ where: eq(tripStatusHistory.tripId, id), orderBy: [desc(tripStatusHistory.createdAt)] });
    const driver = trip.driverUserId
      ? await db.query.profiles.findFirst({ where: eq(profiles.userId, trip.driverUserId) })
      : null;
    return reply.send({ ...trip, driverAvatarUrl: driver?.avatarUrl ?? null, statusHistory: history });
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

  const cancellation = z.object({ reason: z.enum([
    "changed_plans", "wrong_address", "long_wait", "passenger_absent", "vehicle_issue", "safety", "other"
  ]), detail: z.string().trim().max(300).optional() });

  for (const actor of ["passenger", "driver"] as const) {
    const path = actor === "passenger" ? "/trips/:id/cancel" : "/driver/trips/:id/cancel";
    app.post(path, { preHandler: requireAuth }, async (request, reply) => {
      const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
      const body = cancellation.safeParse(request.body);
      if (!params.success || !body.success || (body.data.reason === "other" && !body.data.detail))
        return reply.status(400).send({ error: "Informe o motivo do cancelamento" });
      const { userId } = getAuthUser(request);
      // Neon HTTP parameters cannot contain SQL fragments. Keep the ownership
      // predicate inside the statement and write the history atomically.
      const rows = await queryRows(sql`WITH cancelled AS (
        UPDATE trips SET status = 'cancelled', cancelled_at = now(),
          metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
            'cancellation', jsonb_build_object('actor', ${actor}::text, 'reason', ${body.data.reason}::text, 'detail', ${body.data.detail ?? ""}::text))
        WHERE id = ${params.data.id}
          AND ((${actor}::text = 'passenger' AND user_id = ${userId})
            OR (${actor}::text = 'driver' AND driver_user_id = ${userId}))
          AND status IN ('requested','searching_driver','driver_found','driver_en_route','in_progress')
        RETURNING id
      ) INSERT INTO trip_status_history (trip_id, status, note)
        SELECT id, 'cancelled', ${actor + ": " + body.data.reason}::text FROM cancelled
        RETURNING trip_id`);
      if (!rows.length) return reply.status(409).send({ error: "Corrida indisponível para cancelamento" });
      return db.query.trips.findFirst({ where: eq(trips.id, params.data.id) });
    });
  }

  app.post("/trips/:id/rating", { preHandler: requireAuth }, async (request, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
    const body = z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(300).optional() }).safeParse(request.body);
    if (!params.success || !body.success) return reply.status(400).send({ error: "Avaliação inválida" });
    const { userId } = getAuthUser(request);
    const trip = await db.query.trips.findFirst({ where: eq(trips.id, params.data.id) });
    if (!trip || trip.status !== "completed" || !trip.driverUserId ||
      (trip.userId !== userId && trip.driverUserId !== userId))
      return reply.status(403).send({ error: "Avaliação indisponível" });
    const recipientId = trip.userId === userId ? trip.driverUserId : trip.userId;
    await db.insert(tripRatings).values({ tripId: trip.id, reviewerId: userId, recipientId,
      rating: body.data.rating, comment: body.data.comment }).onConflictDoNothing();
    return { ok: true };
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
