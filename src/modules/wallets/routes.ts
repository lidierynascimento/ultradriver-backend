import type { FastifyInstance } from "fastify";
import { db } from "../../db/index.js";
import { wallets, walletTransactions } from "../../db/schema/index.js";
import { eq, desc } from "drizzle-orm";
import { requireAuth, getAuthUser } from "../../middleware/auth.js";
import { z } from "zod";

export async function registerWalletRoutes(app: FastifyInstance) {
  app.get("/wallet", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    let wallet = await db.query.wallets.findFirst({ where: eq(wallets.userId, auth.userId) });
    if (!wallet) {
      const [created] = await db.insert(wallets).values({ userId: auth.userId, balanceCents: 0 }).returning();
      wallet = created;
    }
    return reply.send(wallet);
  });

  app.get("/wallet/transactions", { preHandler: requireAuth }, async (request, reply) => {
    const auth = getAuthUser(request);
    const q = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) }).safeParse(request.query);
    const limit = q.success ? q.data.limit : 20;
    const wallet = await db.query.wallets.findFirst({ where: eq(wallets.userId, auth.userId) });
    if (!wallet) return reply.send({ items: [], nextCursor: null });
    const items = await db.query.walletTransactions.findMany({
      where: eq(walletTransactions.walletId, wallet.id),
      orderBy: [desc(walletTransactions.createdAt)],
      limit,
    });
    return reply.send({ items, nextCursor: null });
  });
}
