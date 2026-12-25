import type { FastifyInstance } from "fastify";
import { and, desc, eq, isNull, or, lte, gt } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/index.js";
import { appContent, adminAudit } from "../../db/schema/index.js";
import { authorizeAdmin } from "./admin-session.js";
import { requireAuth } from "../../middleware/auth.js";

const https = z.string().url().max(2000).refine(s => s.startsWith("https://"));
const content = z.object({
  kind: z.enum(["ad", "publication"]), audience: z.enum(["all", "driver", "passenger"]),
  title: z.string().trim().min(2).max(150), body: z.string().trim().max(3000).nullable().optional(),
  imageUrl: https, linkUrl: https.nullable().optional(), status: z.enum(["draft", "published"]),
  startsAt: z.string().datetime({ offset: true }).nullable().optional(),
  endsAt: z.string().datetime({ offset: true }).nullable().optional(), confirmed: z.literal(true),
}).refine(v => !v.startsAt || !v.endsAt || new Date(v.endsAt) > new Date(v.startsAt), "Período inválido.");
const values = (b: z.infer<typeof content>) => ({
  kind: b.kind, audience: b.audience, title: b.title, body: b.body || null, imageUrl: b.imageUrl,
  linkUrl: b.linkUrl || null, status: b.status, startsAt: b.startsAt ? new Date(b.startsAt) : null,
  endsAt: b.endsAt ? new Date(b.endsAt) : null, updatedAt: new Date(),
});
export async function registerAdminAppContent(app: FastifyInstance) {
  app.get("/admin/app-content", async (req, reply) => {
    if (!await authorizeAdmin(req, reply)) return;
    return { data: await db.select().from(appContent).where(isNull(appContent.archivedAt)).orderBy(desc(appContent.createdAt)).limit(200) };
  });
  app.post("/admin/app-content", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const b = content.safeParse(req.body); if (!b.success) return reply.code(400).send({ error: "Conteúdo inválido." });
    const [row] = await db.insert(appContent).values(values(b.data)).returning();
    await db.insert(adminAudit).values({ actorId: admin.id, targetId: row.id, action: "content.create" });
    return reply.code(201).send(row);
  });
  app.patch<{ Params: { id: string } }>("/admin/app-content/:id", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const id = z.string().uuid().safeParse(req.params.id), b = content.safeParse(req.body);
    if (!id.success || !b.success) return reply.code(400).send({ error: "Conteúdo inválido." });
    const [row] = await db.update(appContent).set(values(b.data)).where(and(eq(appContent.id, id.data), isNull(appContent.archivedAt))).returning();
    if (!row) return reply.code(404).send({ error: "Conteúdo não encontrado." });
    await db.insert(adminAudit).values({ actorId: admin.id, targetId: id.data, action: "content.update" });
    return row;
  });
  app.delete<{ Params: { id: string } }>("/admin/app-content/:id", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success || !z.object({ confirmed: z.literal(true) }).safeParse(req.body).success) return reply.code(400).send({ error: "Confirmação inválida." });
    const [row] = await db.update(appContent).set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(appContent.id, id.data), isNull(appContent.archivedAt))).returning({ id: appContent.id });
    if (!row) return reply.code(404).send({ error: "Conteúdo não encontrado." });
    await db.insert(adminAudit).values({ actorId: admin.id, targetId: id.data, action: "content.archive" });
    return { ok: true };
  });
  app.get("/app/content", { preHandler: requireAuth }, async (req, reply) => {
    const q = z.object({ audience: z.enum(["driver", "passenger"]), kind: z.enum(["ad", "publication"]).optional() }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "Consulta inválida." });
    const now = new Date();
    const data = await db.select({ id: appContent.id, kind: appContent.kind, title: appContent.title, body: appContent.body,
      imageUrl: appContent.imageUrl, linkUrl: appContent.linkUrl, startsAt: appContent.startsAt, endsAt: appContent.endsAt })
      .from(appContent).where(and(isNull(appContent.archivedAt), eq(appContent.status, "published"),
        or(eq(appContent.audience, "all"), eq(appContent.audience, q.data.audience)),
        q.data.kind ? eq(appContent.kind, q.data.kind) : undefined,
        or(isNull(appContent.startsAt), lte(appContent.startsAt, now)),
        or(isNull(appContent.endsAt), gt(appContent.endsAt, now))))
      .orderBy(desc(appContent.createdAt)).limit(50);
    return { data };
  });
}
