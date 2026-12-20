import { createClerkClient, verifyToken } from "@clerk/backend";
import type { FastifyReply, FastifyRequest } from "fastify";
import { db, dbConfigured } from "../db/index.js";
import { users, profiles, wallets } from "../db/schema/index.js";
import { eq } from "drizzle-orm";

const secretKey = process.env.CLERK_SECRET_KEY;
export const clerkClient = secretKey ? createClerkClient({ secretKey, publishableKey: process.env.CLERK_PUBLISHABLE_KEY }) : null;
export type AuthedRequest = FastifyRequest & { authUser: { clerkUserId: string; userId: string } };

export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  if (!dbConfigured) return reply.status(503).send({ error: "Banco de dados não configurado" });
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) return reply.status(401).send({ error: "Token ausente" });
  if (!secretKey) return reply.status(503).send({ error: "Clerk não configurado" });
  let clerkUserId: string;
  try {
    const verified = await verifyToken(header.slice(7), { secretKey });
    if (!verified.sub) return reply.status(401).send({ error: "Token inválido" });
    clerkUserId = verified.sub;
  } catch {
    return reply.status(401).send({ error: "Sessão inválida" });
  }
  try {
    // A unique Clerk ID makes concurrent first requests safe.
    await db.insert(users).values({ clerkUserId }).onConflictDoNothing();
    const user = await db.query.users.findFirst({ where: eq(users.clerkUserId, clerkUserId) });
    if (!user) return reply.status(503).send({ error: "Não foi possível sincronizar a conta" });
    await db.insert(profiles).values({ userId: user.id, fullName: "Usuário Ultra" }).onConflictDoNothing();
    await db.insert(wallets).values({ userId: user.id, balanceCents: 0 }).onConflictDoNothing();
    (request as AuthedRequest).authUser = { clerkUserId, userId: user.id };
  } catch (err) {
    request.log.error({ err }, "account sync failed");
    return reply.status(503).send({ error: "Banco de dados indisponível" });
  }
}
export function getAuthUser(request: FastifyRequest) {
  return (request as AuthedRequest).authUser;
}
