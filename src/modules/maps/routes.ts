import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getAuthUser, requireAuth } from "../../middleware/auth.js";
import { db } from "../../db/index.js";
import { tripQuotes, serviceCategories } from "../../db/schema/index.js";
import { isNull } from "drizzle-orm";
import { calculatePriceCents } from "../trips/service.js";

const GOOGLE_KEY = process.env.GOOGLE_MAPS_API_KEY;

export async function registerMapsRoutes(app: FastifyInstance) {
  app.get("/maps/places", { preHandler: requireAuth }, async (request, reply) => {
    const q = z.object({ query: z.string().min(2) }).safeParse(request.query);
    if (!q.success) return reply.status(400).send({ error: "Informe a busca" });
    if (!GOOGLE_KEY) return reply.send({ items: [], warning: "GOOGLE_MAPS_API_KEY não configurada no backend" });
    const url = `https://places.googleapis.com/v1/places:searchText`;
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": GOOGLE_KEY, "X-Goog-FieldMask": "places.displayName,places.formattedAddress,places.location" },
      body: JSON.stringify({ textQuery: q.data.query, languageCode: "pt-BR", regionCode: "BR", maxResultCount: 5 }),
    });
    if (!r.ok) return reply.status(502).send({ error: "Falha ao buscar endereços" });
    const data: any = await r.json();
    const items = (data.places || []).map((p: any) => ({
      name: p.displayName?.text,
      address: p.formattedAddress,
      lat: p.location?.latitude,
      lng: p.location?.longitude,
    }));
    return reply.send({ items });
  });

  app.post("/maps/estimate", { preHandler: requireAuth }, async (request, reply) => {
    const body = z.object({
      origin: z.object({ lat: z.number(), lng: z.number() }),
      destination: z.object({ lat: z.number(), lng: z.number() }),
      category: z.string().default("ultra"),
    }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "Dados inválidos" });
    const { origin, destination, category } = body.data;
    const activeCategories = await db.select({ code: serviceCategories.code }).from(serviceCategories).where(isNull(serviceCategories.archivedAt));
    const categoryIds = activeCategories.map(c => c.code);
    if (!categoryIds.includes(category)) return reply.status(400).send({ error: "Categoria indisponível." });
    if (!GOOGLE_KEY) {
      // safe fallback estimate (demo) when key missing
      const distanceMeters = 5200; const durationSeconds = 900;
      return reply.send({ distanceMeters, durationSeconds, priceCents: calculatePriceCents(distanceMeters, durationSeconds, category), currency: "BRL", polyline: null, warning: "GOOGLE_MAPS_API_KEY não configurada; estimativa de demonstração" });
    }
    const url = "https://routes.googleapis.com/directions/v2:computeRoutes";
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": GOOGLE_KEY, "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline" },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
        destination: { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } },
        travelMode: "DRIVE",
        computeAlternativeRoutes: false,
        routingPreference: "TRAFFIC_AWARE",
      }),
    });
    if (!r.ok) return reply.status(502).send({ error: "Falha ao calcular rota" });
    const data: any = await r.json();
    const routes: { distanceMeters: number; durationSeconds: number; priceCents: number; currency: string; polyline: string | null; prices: Record<string, number> }[] = (data.routes || []).map((route: { distanceMeters?: number; duration?: string; polyline?: { encodedPolyline?: string } }) => {
      const distanceMeters = route.distanceMeters ?? 0;
      const durationSeconds = Number(String(route.duration || "0s").replace("s", "")) || 0;
      const prices = Object.fromEntries(categoryIds.map(id => [id, calculatePriceCents(distanceMeters, durationSeconds, id)]));
      return {
        distanceMeters, durationSeconds, priceCents: calculatePriceCents(distanceMeters, durationSeconds, category),
        currency: "BRL", polyline: route.polyline?.encodedPolyline ?? null, prices,
      };
    });
    if (!routes.length) return reply.status(502).send({ error: "Nenhuma rota disponível" });
    const { userId } = getAuthUser(request);
    const expiresAt = new Date(Date.now() + 120_000);
    const rows = routes.flatMap((route, index) => categoryIds.map(category => ({
      userId, originLat: String(origin.lat), originLng: String(origin.lng),
      destinationLat: String(destination.lat), destinationLng: String(destination.lng),
      category, distanceMeters: route.distanceMeters, durationSeconds: Math.round(route.durationSeconds),
      priceCents: route.prices[category], expiresAt, index,
    })));
    if (rows.some(r => r.distanceMeters <= 0 || r.durationSeconds <= 0)) return reply.status(502).send({ error: "Rota inválida" });
    const saved = await db.insert(tripQuotes).values(rows.map(({ index, ...row }) => row)).returning({
      id: tripQuotes.id, category: tripQuotes.category, distanceMeters: tripQuotes.distanceMeters,
      durationSeconds: tripQuotes.durationSeconds, priceCents: tripQuotes.priceCents,
    });
    const options = routes.map((route, i) => ({
      ...route, expiresAt: expiresAt.toISOString(),
      quoteIds: Object.fromEntries(categoryIds.map(category => {
        const row = saved.find(q => q.category === category && q.distanceMeters === route.distanceMeters &&
          q.durationSeconds === Math.round(route.durationSeconds));
        return [category, row?.id];
      })),
    }));
    return reply.send({ ...options[0], alternatives: options });
  });

  app.post("/maps/route", { preHandler: requireAuth }, async (request, reply) => {
    // Alias para estimate (retorna polyline). Reaproveita o handler já autenticado.
    const r = await app.inject({
      method: "POST",
      url: "/maps/estimate",
      payload: request.body as any,
      headers: { authorization: (request.headers.authorization as string) || "" },
    });
    const payload = r.payload ? JSON.parse(r.payload) : null;
    return reply.status(r.statusCode).send(payload);
  });
}
