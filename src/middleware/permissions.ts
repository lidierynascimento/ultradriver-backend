import type { FastifyRequest, FastifyReply } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { driverProfiles, rolePermissions, userRoles } from "../db/schema/index.js";
import { getAuthUser } from "./auth.js";

export async function getAccess(userId: string) {
  const assignments = await db.select({ role: userRoles.roleCode })
    .from(userRoles).where(eq(userRoles.userId, userId));
  const grants = await db.select({
    role: userRoles.roleCode, permission: rolePermissions.permissionCode,
  }).from(userRoles).innerJoin(rolePermissions, eq(userRoles.roleCode, rolePermissions.roleCode))
    .where(eq(userRoles.userId, userId));
  const driver = await db.query.driverProfiles.findFirst({ where: eq(driverProfiles.userId, userId) });
  const permissions = grants.filter(g =>
    g.role !== "driver" || driver?.approval === "approved" && !driver.archivedAt
  ).map(g => g.permission);
  return { roles: assignments.map(a => a.role), permissions: [...new Set(permissions)] };
}

// Use after requireAuth in the preHandler chain.
export function requirePermission(permission: string) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const access = await getAccess(getAuthUser(request).userId);
    if (!access.permissions.includes(permission)) {
      return reply.status(403).send({ error: "Permissão insuficiente" });
    }
  };
}
