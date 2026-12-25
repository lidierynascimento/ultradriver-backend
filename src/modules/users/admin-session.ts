import type { FastifyInstance } from "fastify";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { sql as drizzleSql, eq } from "drizzle-orm";
import { db, dbConfigured } from "../../db/index.js";
import { users, profiles } from "../../db/schema/index.js";
import { getAccess } from "../../middleware/permissions.js";

let verifier: { issuer: string; audience: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

function accessVerifier() {
  const domain = process.env.CF_ACCESS_TEAM_DOMAIN?.trim().replace(/\/$/, "");
  const audience = process.env.CF_ACCESS_AUD?.trim();
  if (!domain || !audience) return undefined;
  // Accept only Cloudflare Access team issuers.
  const issuer = domain.startsWith("https://") ? domain : `https://${domain}`;
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/i.test(issuer)) return undefined;
  if (!verifier || verifier.issuer !== issuer || verifier.audience !== audience) {
    verifier = { issuer, audience, keys: createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)) };
  }
  return verifier;
}

export async function registerAdminSessionRoutes(app: FastifyInstance) {
  app.get("/admin/session", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const config = accessVerifier();
    if (!config || !dbConfigured) return reply.code(503).send({ error: "Cloudflare Access ou banco não configurado." });
    const token = request.headers["cf-access-jwt-assertion"];
    if (typeof token !== "string" || !token) return reply.code(401).send({ error: "Sessão Access ausente." });
    let email: string;
    try {
      const { payload } = await jwtVerify(token, config.keys, {
        issuer: config.issuer, audience: config.audience, algorithms: ["RS256"],
        requiredClaims: ["exp", "sub", "email"],
      });
      if (typeof payload.email !== "string" || !payload.email.includes("@")) throw new Error("Email inválido");
      email = payload.email.trim().toLowerCase();
    } catch {
      return reply.code(401).send({ error: "Sessão Access inválida ou expirada." });
    }
    const matches = await db.select({ id: users.id, email: users.email }).from(users)
      .where(drizzleSql`lower(${users.email}) = ${email}`).limit(2);
    if (matches.length !== 1) return reply.code(403).send({ error: "Conta administrativa não encontrada ou ambígua." });
    const access = await getAccess(matches[0].id);
    if (!access.permissions.includes("admin:access") || !access.roles.includes("admin")) {
      return reply.code(403).send({ error: "Permissão administrativa insuficiente." });
    }
    const [profile] = await db.select({ name: profiles.fullName }).from(profiles).where(eq(profiles.userId, matches[0].id)).limit(1);
    return { user: { name: profile?.name || email, email }, permissions: access.permissions };
  });
}
