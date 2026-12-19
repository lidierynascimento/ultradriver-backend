import { createClerkClient, verifyToken } from "@clerk/backend";
import type { FastifyReply, FastifyRequest } from "fastify";
import { db, dbConfigured } from "../db/index.js";
import { users, profiles, wallets } from "../db/schema/index.js";
import { eq } from "drizzle-orm";

const secretKey = process.env.CLERK_SECRET_KEY;
const publishableKey = process.env.CLERK_PUBLISHABLE_KEY;
export const clerkClient = secretKey ? createClerkClient({ secretKey, publishableKey }) : null;

export type AuthedRequest = FastifyRequest & { authUser: { clerkUserId: string; userId: string } };

export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  if (!dbConfigured) return reply.status(503).send({ error: "Banco de dados não configurado" });
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) return reply.status(401).send({ error: "Token ausente" });
  const token = header.slice(7);
  if (!secretKey) return reply.status(500).send({ error: "CLERK_SECRET_KEY não configurada" });
  try {
    const verified = await verifyToken(token, { secretKey });
    const clerkUserId = verified.sub;
    if (!clerkUserId) return reply.status(401).send({ error: "Token inválido" });

    let user = await db.query.users.findFirst({ where: eq(users.clerkUserId, clerkUserId) });
    if (!user) {
      const [created] = await db.insert(users).values({ clerkUserId, email: (verified as any).email ?? null }).returning();
      user = created;
      await db.insert(profiles).values({ userId: user.id, fullName: "Usuário Ultra" }).onConflictDoNothing();
      await db.insert(wallets).values({ userId: user.id, balanceCents: 0 }).onConflictDoNothing();
    } else {
      // ensure profile/wallet exist (idempotent)
      const p = await db.query.profiles.findFirst({ where: eq(profiles.userId, user.id) });
      if (!p) await db.insert(profiles).values({ userId: user.id, fullName: "Usuário Ultra" }).onConflictDoNothing();
      const w = await db.query.wallets.findFirst({ where: eq(wallets.userId, user.id) });
      if (!w) await db.insert(wallets).values({ userId: user.id, balanceCents: 0 }).onConflictDoNothing();
    }
    (request as AuthedRequest).authUser = { clerkUserId, userId: user.id };
  } catch (err) {
    request.log.warn({ err }, "auth failed");
    return reply.status(401).send({ error: "Não autorizado" });
  }
}

export function getAuthUser(request: FastifyRequest) {
  return (request as AuthedRequest).authUser;
}
