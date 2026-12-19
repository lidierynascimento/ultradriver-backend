import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/index.js";
import { users, profiles, wallets } from "../../db/schema/index.js";
import { eq } from "drizzle-orm";
import { requireAuth, getAuthUser } from "../../middleware/auth.js";

const updateSchema = z.object({
  fullName: z.string().min(2).optional(),
  phone: z.string().min(8).nullable().optional(),
  avatarUrl: z.string().url().nullable().optional(),
});

export async function registerMeRoutes(app: FastifyInstance) {
  app.get("/me", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    const user = await db.query.users.findFirst({ where: eq(users.id, auth.userId) });
    const profile = await db.query.profiles.findFirst({ where: eq(profiles.userId, auth.userId) });
    return reply.send({
      id: user?.id,
      clerkUserId: user?.clerkUserId,
      email: user?.email,
      profile: profile ? {
        fullName: profile.fullName,
        phone: profile.phone,
        avatarUrl: profile.avatarUrl,
        acceptedTermsAt: profile.acceptedTermsAt,
        acceptedPrivacyAt: profile.acceptedPrivacyAt,
      } : null,
    });
  });

  app.patch("/me", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    const parsed = updateSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: "Dados inválidos", details: parsed.error.flatten() });
    const data = parsed.data;
    const existing = await db.query.profiles.findFirst({ where: eq(profiles.userId, auth.userId) });
    if (!existing) {
      const [created] = await db.insert(profiles).values({
        userId: auth.userId,
        fullName: data.fullName ?? "Usuário Ultra",
        phone: data.phone ?? null,
        avatarUrl: data.avatarUrl ?? null,
      }).returning();
      return reply.send(created);
    }
    const [updated] = await db.update(profiles).set({
      ...(data.fullName !== undefined ? { fullName: data.fullName } : {}),
      ...(data.phone !== undefined ? { phone: data.phone } : {}),
      ...(data.avatarUrl !== undefined ? { avatarUrl: data.avatarUrl } : {}),
      updatedAt: new Date(),
    }).where(eq(profiles.userId, auth.userId)).returning();
    return reply.send(updated);
  });

  app.post("/me/sync", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    const schema = z.object({
      fullName: z.string().min(2),
      phone: z.string().min(8).optional().nullable(),
      acceptedTerms: z.boolean().optional(),
      acceptedPrivacy: z.boolean().optional(),
      email: z.string().email().optional().nullable(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: "Dados inválidos", details: parsed.error.flatten() });
    const { fullName, phone, acceptedTerms, acceptedPrivacy, email } = parsed.data;
    if (email) await db.update(users).set({ email, updatedAt: new Date() }).where(eq(users.id, auth.userId));
    const existing = await db.query.profiles.findFirst({ where: eq(profiles.userId, auth.userId) });
    const now = new Date();
    if (!existing) {
      await db.insert(profiles).values({
        userId: auth.userId, fullName, phone: phone ?? null,
        acceptedTermsAt: acceptedTerms ? now : null,
        acceptedPrivacyAt: acceptedPrivacy ? now : null,
      }).onConflictDoNothing();
    } else {
      await db.update(profiles).set({
        fullName,
        phone: phone ?? existing.phone,
        ...(acceptedTerms ? { acceptedTermsAt: existing.acceptedTermsAt ?? now } : {}),
        ...(acceptedPrivacy ? { acceptedPrivacyAt: existing.acceptedPrivacyAt ?? now } : {}),
        updatedAt: now,
      }).where(eq(profiles.userId, auth.userId));
    }
    const w = await db.query.wallets.findFirst({ where: eq(wallets.userId, auth.userId) });
    if (!w) await db.insert(wallets).values({ userId: auth.userId, balanceCents: 0 }).onConflictDoNothing();
    return reply.send({ ok: true });
  });
}
