import type { FastifyInstance } from "fastify";
import { and, count, eq, ilike, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/index.js";
import { cities, franchises, adminAudit } from "../../db/schema/index.js";
import { authorizeAdmin } from "./admin-session.js";

const citySchema = z.object({ name: z.string().trim().min(2).max(100), state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/), confirmed: z.literal(true) });
const optionalText = z.string().trim().max(200).optional().default("");
const optionalEmail = z.union([z.literal(""), z.string().trim().email().max(254)]).optional().default("");
const franchiseDetails = z.object({
  legalName: optionalText, tradeName: optionalText, cnpj: z.string().trim().max(20).optional().default(""),
  duns: z.string().trim().max(12).optional().default(""), stateRegistration: optionalText, municipalRegistration: optionalText,
  responsibleName: optionalText, responsibleCpf: z.string().trim().max(14).optional().default(""),
  responsibleRole: optionalText, responsiblePhone: optionalText, responsibleEmail: optionalEmail,
  phone: optionalText, billingEmail: optionalEmail, billingContact: optionalText,
  postalCode: optionalText, street: optionalText, number: optionalText, complement: optionalText, neighborhood: optionalText,
  legalCity: optionalText, legalState: z.string().trim().max(2).optional().default(""),
  googleAccountEmail: optionalEmail, googleDeveloperId: optionalText,
  appleAccountEmail: optionalEmail, appleTeamId: optionalText,
}).superRefine((d, ctx) => {
  const cnpj = d.cnpj.replace(/[.\/ -]/g, "").toUpperCase();
  const cpf = d.responsibleCpf.replace(/[. -]/g, "");
  if (cnpj && !/^[A-Z0-9]{12}[0-9]{2}$/.test(cnpj)) ctx.addIssue({ code: "custom", path: ["cnpj"], message: "CNPJ inválido." });
  if (cpf && !/^\d{11}$/.test(cpf)) ctx.addIssue({ code: "custom", path: ["responsibleCpf"], message: "CPF inválido." });
  if (d.duns && !/^\d{9}$/.test(d.duns)) ctx.addIssue({ code: "custom", path: ["duns"], message: "DUNS deve ter 9 dígitos." });
});
const franchiseSchema = z.object({ name: z.string().trim().min(2).max(150), cityId: z.string().uuid(),
  status: z.enum(["pending", "active", "suspended"]), contactEmail: z.string().email().max(254).nullable().optional(),
  details: franchiseDetails.optional(), confirmed: z.literal(true) });
const confirm = z.object({ confirmed: z.literal(true) });
const query = z.object({ search: z.string().trim().max(100).default(""), page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10) });
export async function registerAdminLocations(app: FastifyInstance) {
  app.get<{ Params: { kind: string } }>("/admin/locations/:kind", async (req, reply) => {
    if (!await authorizeAdmin(req, reply)) return;
    const q = query.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "Consulta inválida." });
    const { search, page, limit } = q.data;
    const pattern = '%' + search.replace(/[\\%_]/g, "\\$&") + '%';
    if (req.params.kind === "cities") {
      const filter = and(isNull(cities.archivedAt), search ? ilike(cities.name, pattern) : undefined);
      const [data, totals] = await Promise.all([db.select().from(cities).where(filter).limit(limit).offset((page-1)*limit),
        db.select({ total: count() }).from(cities).where(filter)]);
      return { data, pagination: { total: totals[0]?.total || 0 } };
    }
    if (req.params.kind === "franchises") {
      const filter = and(isNull(franchises.archivedAt), search ? ilike(franchises.name, pattern) : undefined);
      const [data, totals] = await Promise.all([
        db.select({ id: franchises.id, name: franchises.name, cityId: franchises.cityId, status: franchises.status,
          contactEmail: franchises.contactEmail, city: cities.name, state: cities.state })
          .from(franchises).innerJoin(cities, eq(cities.id, franchises.cityId)).where(filter).limit(limit).offset((page-1)*limit),
        db.select({ total: count() }).from(franchises).where(filter)]);
      return { data, pagination: { total: totals[0]?.total || 0 } };
    }
    return reply.code(404).send({ error: "Tipo inválido." });
  });
  app.get<{ Params: { id: string } }>("/admin/locations/franchises/:id", async (req, reply) => {
    if (!await authorizeAdmin(req, reply)) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return reply.code(400).send({ error: "ID inválido." });
    const [row] = await db.select({ franchise: franchises, city: cities.name, state: cities.state })
      .from(franchises).innerJoin(cities, eq(cities.id, franchises.cityId))
      .where(and(eq(franchises.id, id.data), isNull(franchises.archivedAt)));
    if (!row) return reply.code(404).send({ error: "Franquia não encontrada." });
    return { ...row.franchise, city: row.city, state: row.state };
  });
  for (const kind of ["cities", "franchises"] as const) {
    const base = "/admin/locations/" + kind;
    app.post(base, async (req, reply) => {
      const admin = await authorizeAdmin(req, reply); if (!admin) return;
      if (kind === "cities") {
        const b = citySchema.safeParse(req.body); if (!b.success) return reply.code(400).send({ error: "Cidade inválida." });
        const [row] = await db.insert(cities).values({ name: b.data.name, state: b.data.state }).returning();
        await db.insert(adminAudit).values({ actorId: admin.id, targetId: row.id, action: "city.create" }); return reply.code(201).send(row);
      }
      const b = franchiseSchema.safeParse(req.body); if (!b.success) return reply.code(400).send({ error: "Franquia inválida." });
      const [city] = await db.select().from(cities).where(and(eq(cities.id, b.data.cityId), isNull(cities.archivedAt)));
      if (!city) return reply.code(404).send({ error: "Cidade não encontrada." });
      const [row] = await db.insert(franchises).values({ name: b.data.name, cityId: b.data.cityId, status: b.data.status, contactEmail: b.data.contactEmail, details: b.data.details }).returning();
      await db.insert(adminAudit).values({ actorId: admin.id, targetId: row.id, action: "franchise.create" }); return reply.code(201).send(row);
    });
    app.patch<{ Params: { id: string } }>(base + "/:id", async (req, reply) => {
      const admin = await authorizeAdmin(req, reply); if (!admin) return;
      const id = z.string().uuid().safeParse(req.params.id);
      if (!id.success) return reply.code(400).send({ error: "ID inválido." });
      if (kind === "cities") {
        const b = citySchema.safeParse(req.body); if (!b.success) return reply.code(400).send({ error: "Cidade inválida." });
        await db.update(cities).set({ name: b.data.name, state: b.data.state }).where(and(eq(cities.id, id.data), isNull(cities.archivedAt)));
      } else {
        const b = franchiseSchema.safeParse(req.body); if (!b.success) return reply.code(400).send({ error: "Franquia inválida." });
        const [city] = await db.select().from(cities).where(and(eq(cities.id, b.data.cityId), isNull(cities.archivedAt)));
        if (!city) return reply.code(404).send({ error: "Cidade não encontrada." });
        await db.update(franchises).set({ name: b.data.name, cityId: b.data.cityId, status: b.data.status, contactEmail: b.data.contactEmail, details: b.data.details })
          .where(and(eq(franchises.id, id.data), isNull(franchises.archivedAt)));
      }
      await db.insert(adminAudit).values({ actorId: admin.id, targetId: id.data, action: kind + ".update" }); return { ok: true };
    });
    app.delete<{ Params: { id: string } }>(base + "/:id", async (req, reply) => {
      const admin = await authorizeAdmin(req, reply); if (!admin) return;
      const id = z.string().uuid().safeParse(req.params.id);
      if (!id.success || !confirm.safeParse(req.body).success) return reply.code(400).send({ error: "Confirmação inválida." });
      if (kind === "cities") {
        const [linked] = await db.select({ id: franchises.id }).from(franchises).where(and(eq(franchises.cityId, id.data), isNull(franchises.archivedAt))).limit(1);
        if (linked) return reply.code(409).send({ error: "Arquive as franquias vinculadas primeiro." });
        await db.update(cities).set({ archivedAt: new Date() }).where(eq(cities.id, id.data));
      } else await db.update(franchises).set({ archivedAt: new Date() }).where(eq(franchises.id, id.data));
      await db.insert(adminAudit).values({ actorId: admin.id, targetId: id.data, action: kind + ".archive" }); return { ok: true };
    });
  }
}
