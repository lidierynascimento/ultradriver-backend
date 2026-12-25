import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { sql as drizzleSql } from "drizzle-orm";
import { db, dbConfigured } from "../../db/index.js";
import { users, profiles } from "../../db/schema/index.js";
import { eq } from "drizzle-orm";
import { getAccess } from "../../middleware/permissions.js";

let verifier: { issuer: string; audience: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;
function accessVerifier() {
  const domain = process.env.CF_ACCESS_TEAM_DOMAIN?.trim().replace(/\/$/, "");
  const audience = process.env.CF_ACCESS_AUD?.trim();
  if (!domain || !audience) return undefined;
  const issuer = domain.startsWith("https://") ? domain : `https://${domain}`;
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/i.test(issuer)) return undefined;
  if (!verifier || verifier.issuer !== issuer || verifier.audience !== audience) {
    verifier = { issuer, audience, keys: createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)) };
  }
  return verifier;
}

export async function authorizeAdmin(request: FastifyRequest, reply: FastifyReply) {
  reply.header("Cache-Control", "no-store");
  const config = accessVerifier();
  if (!config || !dbConfigured) {
    reply.code(503).send({ error: "Cloudflare Access ou banco não configurado." }); return null;
  }
  const token = request.headers["cf-access-jwt-assertion"];
  if (typeof token !== "string" || !token) {
    reply.code(401).send({ error: "Sessão Access ausente." }); return null;
  }
  let email: string;
  try {
    const { payload } = await jwtVerify(token, config.keys, {
      issuer: config.issuer, audience: config.audience, algorithms: ["RS256"],
      requiredClaims: ["exp", "sub", "email"],
    });
    if (typeof payload.email !== "string" || !payload.email.includes("@")) throw new Error("Email inválido");
    email = payload.email.trim().toLowerCase();
  } catch {
    reply.code(401).send({ error: "Sessão Access inválida ou expirada." }); return null;
  }
  const matches = await db.select({ id: users.id }).from(users)
    .where(drizzleSql`lower(${users.email}) = ${email}`).limit(2);
  if (matches.length !== 1) {
    reply.code(403).send({ error: "Conta administrativa não encontrada ou ambígua." }); return null;
  }
  const access = await getAccess(matches[0].id);
  if (!access.permissions.includes("admin:access") || !access.roles.includes("admin")) {
    reply.code(403).send({ error: "Permissão administrativa insuficiente." }); return null;
  }
  return { id: matches[0].id, email, permissions: access.permissions };
}

export async function registerAdminSessionRoutes(app: FastifyInstance) {
  app.get("/admin/session", async (request, reply) => {
    const admin = await authorizeAdmin(request, reply);
    if (!admin) return;
    const [profile] = await db.select({ name: profiles.fullName }).from(profiles).where(eq(profiles.userId, admin.id)).limit(1);
    return { user: { name: profile?.name || admin.email, email: admin.email }, permissions: admin.permissions };
  });
}
