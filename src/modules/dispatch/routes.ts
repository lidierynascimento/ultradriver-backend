import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, sql, queryRows } from "../../db/index.js";
import { trips, tripStatusHistory } from "../../db/schema/index.js";
import { getAuthUser, requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/permissions.js";

export async function registerDispatchRoutes(app: FastifyInstance) {
  const approved = [requireAuth, requirePermission("driver:accept_trip")];
  app.post("/driver/availability", { preHandler: approved }, async (request, reply) => {
    const parsed = z.object({ online: z.boolean() }).safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: "Disponibilidade inválida" });
    const { userId } = getAuthUser(request);
    if (parsed.data.online) {
      await queryRows(sql`INSERT INTO driver_availability (user_id, online_until)
        VALUES (${userId}, now() + interval '45 seconds')
        ON CONFLICT (user_id) DO UPDATE SET online_until = excluded.online_until`);
    } else {
      await queryRows(sql`DELETE FROM driver_availability WHERE user_id = ${userId}`);
    }
    return { online: parsed.data.online };
  });
  app.get("/driver/requests", { preHandler: approved }, async (request, reply) => {
    const { userId } = getAuthUser(request);
    const online = await queryRows(sql`SELECT 1 FROM driver_availability WHERE user_id = ${userId} AND online_until > now()`);
    if (!online.length) return { items: [], active: null };
    const items = await queryRows(sql`SELECT t.id, t.status, t.category, p.full_name AS "passengerName", p.avatar_url AS "passengerAvatar", origin_address AS "originAddress",
      destination_address AS "destinationAddress", origin_lat AS "originLat", origin_lng AS "originLng",
      destination_lat AS "destinationLat", destination_lng AS "destinationLng",
      distance_meters AS "distanceMeters", duration_seconds AS "durationSeconds", price_cents AS "priceCents"
      FROM trips t LEFT JOIN profiles p ON p.user_id = t.user_id WHERE t.status = 'searching_driver' AND t.user_id <> ${userId} AND t.requested_at > now() - interval '5 minutes'
      ORDER BY t.requested_at DESC LIMIT 20`);
    const active = await queryRows(sql`SELECT t.*, p.full_name AS "passengerName", p.avatar_url AS "passengerAvatar"
      FROM trips t LEFT JOIN profiles p ON p.user_id = t.user_id WHERE t.driver_user_id = ${userId}
      AND t.status IN ('driver_found','driver_en_route','in_progress') LIMIT 1`);
    return { items, active: active[0] ?? null };
  });
  app.post("/driver/trips/:id/accept", { preHandler: approved }, async (request, reply) => {
    const parsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
    if (!parsed.success) return reply.status(400).send({ error: "ID inválido" });
    const { userId } = getAuthUser(request);
    // The unique partial index prevents one driver accepting two active trips.
    try {
      const rows = await queryRows(sql`UPDATE trips SET driver_user_id = ${userId}, status = 'driver_found',
        driver_name = (SELECT full_name FROM profiles WHERE user_id = ${userId}),
        driver_vehicle = (SELECT vehicle_model FROM driver_profiles WHERE user_id = ${userId}),
        driver_plate = (SELECT vehicle_plate FROM driver_profiles WHERE user_id = ${userId})
        WHERE id = ${parsed.data.id} AND user_id <> ${userId} AND status = 'searching_driver'
          AND requested_at > now() - interval '5 minutes'
          AND EXISTS (SELECT 1 FROM driver_availability WHERE user_id = ${userId} AND online_until > now())
        RETURNING id`);
      if (!rows.length) return reply.status(409).send({ error: "Corrida indisponível ou motorista offline" });
    } catch (err: any) {
      if (err.code === "23505") return reply.status(409).send({ error: "Você já possui uma corrida ativa" });
      throw err;
    }
    await db.insert(tripStatusHistory).values({ tripId: parsed.data.id, status: "driver_found" });
    return db.query.trips.findFirst({ where: eq(trips.id, parsed.data.id) });
  });
  app.post("/driver/trips/:id/navigation", { preHandler: approved }, async (request, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
    const body = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).safeParse(request.body);
    if (!params.success || !body.success) return reply.status(400).send({ error: "Localização inválida" });
    const { userId } = getAuthUser(request);
    const rows = await queryRows(sql`SELECT status, origin_lat, origin_lng, destination_lat, destination_lng
      FROM trips WHERE id = ${params.data.id} AND driver_user_id = ${userId}
      AND status IN ('driver_found','driver_en_route','in_progress')`);
    if (!rows.length) return reply.status(404).send({ error: "Corrida ativa não encontrada" });
    const key = process.env.GOOGLE_MAPS_API_KEY;
    if (!key) return reply.status(503).send({ error: "Rotas indisponíveis" });
    const trip = rows[0];
    const inTrip = trip.status === "in_progress";
    const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline" },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: body.data.lat, longitude: body.data.lng } } },
        destination: { location: { latLng: {
          latitude: Number(inTrip ? trip.destination_lat : trip.origin_lat),
          longitude: Number(inTrip ? trip.destination_lng : trip.origin_lng)
        } } }, travelMode: "DRIVE", routingPreference: "TRAFFIC_AWARE"
      })
    });
    if (!response.ok) return reply.status(502).send({ error: "Falha ao traçar navegação" });
    const data: any = await response.json();
    const route = data.routes?.[0];
    if (!route?.polyline?.encodedPolyline) return reply.status(502).send({ error: "Rota indisponível" });
    return { distanceMeters: route.distanceMeters, durationSeconds: Number(String(route.duration).replace("s", "")),
      polyline: route.polyline.encodedPolyline };
  });
  app.post("/driver/trips/:id/advance", { preHandler: approved }, async (request, reply) => {
    const parsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
    const body = z.object({ status: z.enum(["driver_en_route", "in_progress", "completed"]) }).safeParse(request.body);
    if (!parsed.success || !body.success) return reply.status(400).send({ error: "Dados inválidos" });
    const previous = { driver_en_route: "driver_found", in_progress: "driver_en_route", completed: "in_progress" } as const;
    const { userId } = getAuthUser(request);
    const status = body.data.status;
    const rows = await queryRows(sql`UPDATE trips SET status = ${status}::trip_status,
      completed_at = CASE WHEN ${status} = 'completed' THEN now() ELSE completed_at END
      WHERE id = ${parsed.data.id} AND driver_user_id = ${userId}
        AND status = ${previous[status]}::trip_status RETURNING id`);
    if (!rows.length) return reply.status(409).send({ error: "Transição indisponível" });
    await db.insert(tripStatusHistory).values({ tripId: parsed.data.id, status });
    return db.query.trips.findFirst({ where: eq(trips.id, parsed.data.id) });
  });
}
