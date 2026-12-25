import { randomUUID } from "node:crypto";
import { syncPrimaryVehicle, syncVehicleDrivers } from "./vehicle-sync.js";
import type { FastifyInstance } from "fastify";
import { and, eq, inArray, isNull, isNotNull, ilike, count, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/index.js";
import { users, profiles, userRoles, driverProfiles, passengerProfiles, userAddresses, vehicles,
  driverVehicles, vehicleCategories, serviceCategories, adminAudit, driverAvailability, trips, driverKycEvents, tripRatings } from "../../db/schema/index.js";
import { clerkClient } from "../../middleware/auth.js";
import { authorizeAdmin } from "./admin-session.js";

const idSchema = z.string().uuid();
const roleSchema = z.enum(["driver", "passenger"]);
const addressSchema = z.object({
  postalCode: z.string().max(12).nullable().optional(), street: z.string().max(160).nullable().optional(),
  number: z.string().max(20).nullable().optional(), complement: z.string().max(100).nullable().optional(),
  neighborhood: z.string().max(100).nullable().optional(), city: z.string().max(100).nullable().optional(),
  state: z.string().length(2).nullable().optional(),
});
const profileSchema = z.object({
  name: z.string().trim().min(2).max(150),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
  avatarUrl: z.string().url().startsWith("https://").max(2000).nullable().optional(),
  address: addressSchema.optional(),
});
const driverInfo = {
  licenseCategory: z.enum(["A", "B", "AB", "C", "D", "E"]).nullable().optional(),
  licenseExpiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  licenseNumber: z.string().trim().max(20).nullable().optional(),
  hasEar: z.boolean().nullable().optional(),
  hasDrivingExperience: z.boolean().nullable().optional(),
  previousApps: z.string().trim().max(300).nullable().optional(),
  experienceMonths: z.number().int().min(0).max(900).nullable().optional(),
};
const createSchema = profileSchema.extend({
  ...driverInfo,
  email: z.string().trim().email().max(254).transform(s => s.toLowerCase()),
  password: z.string().min(8).max(128).optional(),
  emailOwnershipConfirmed: z.literal(true),
  roles: z.array(roleSchema).min(1).max(2),
  confirmed: z.literal(true),
});
const updateSchema = profileSchema.extend({
  ...driverInfo,
  approval: z.enum(["pending", "approved", "rejected", "suspended"]).optional(),
  confirmed: z.literal(true),
});
const vehicleSchema = z.object({
  plate: z.string().transform(s => s.replace(/[^a-z0-9]/gi, "").toUpperCase()).refine(s => /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(s)),
  model: z.string().trim().min(2).max(100), color: z.string().max(60).nullable().optional(),
  year: z.number().int().min(1950).max(2100).nullable().optional(),
  categories: z.array(z.string().max(40)).min(1).max(20), confirmed: z.literal(true),
});
const confirmation = z.object({ confirmed: z.literal(true) });
const audit = (actorId: string, targetId: string, action: string) => db.insert(adminAudit).values({ actorId, targetId, action });
async function protectedTarget(id: string) {
  const roles = await db.select({ role: userRoles.roleCode }).from(userRoles).where(eq(userRoles.userId, id));
  return roles.some(r => r.role === "admin");
}
async function validCategories(codes: string[]) {
  const unique = [...new Set(codes)];
  const found = await db.select({ code: serviceCategories.code }).from(serviceCategories).where(and(inArray(serviceCategories.code, unique), isNull(serviceCategories.archivedAt)));
  return found.length === unique.length;
}

export async function registerAdminManagement(app: FastifyInstance) {
  app.get("/admin/categories", async (req, reply) => {
    if (!await authorizeAdmin(req, reply)) return;
    return { data: await db.select().from(serviceCategories).where(isNull(serviceCategories.archivedAt)) };
  });
  const categorySchema = z.object({
    code: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{1,39}$/),
    name: z.string().trim().min(2).max(80),
    imageUrl: z.string().url().startsWith("https://").max(2000).nullable().optional(),
    categoryFeeBps: z.number().int().min(0).max(10000),
    cancellationFeeCents: z.number().int().min(0).max(1000000), confirmed: z.literal(true),
  });
  app.post("/admin/categories", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const b = categorySchema.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Categoria inválida." });
    const existing = await db.query.serviceCategories.findFirst({ where: eq(serviceCategories.code, b.data.code) });
    if (existing) return reply.code(409).send({ error: "Código de categoria já utilizado." });
    const { confirmed, ...values } = b.data;
    await db.batch([db.insert(serviceCategories).values(values), db.insert(adminAudit).values({ actorId: admin.id, action: "category.create." + values.code })]);
    return reply.code(201).send({ code: values.code });
  });
  app.patch<{ Params: { code: string } }>("/admin/categories/:code", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const b = categorySchema.safeParse(req.body);
    if (!b.success || b.data.code !== req.params.code) return reply.code(400).send({ error: "Categoria inválida. O código não pode ser alterado." });
    const { code, confirmed, ...values } = b.data;
    const rows = await db.update(serviceCategories).set(values).where(and(eq(serviceCategories.code, code), isNull(serviceCategories.archivedAt))).returning();
    if (!rows.length) return reply.code(404).send({ error: "Categoria não encontrada." });
    await db.insert(adminAudit).values({ actorId: admin.id, action: "category.update." + code }); return { ok: true };
  });
  app.delete<{ Params: { code: string } }>("/admin/categories/:code", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    if (!confirmation.safeParse(req.body).success) return reply.code(400).send({ error: "Confirmação inválida." });
    const rows = await db.update(serviceCategories).set({ archivedAt: new Date() })
      .where(and(eq(serviceCategories.code, req.params.code), isNull(serviceCategories.archivedAt))).returning();
    if (!rows.length) return reply.code(404).send({ error: "Categoria não encontrada." });
    await db.insert(adminAudit).values({ actorId: admin.id, action: "category.archive." + req.params.code }); return { ok: true };
  });
  app.get<{ Params: { id: string } }>("/admin/registrations/:id", async (req, reply) => {
    if (!await authorizeAdmin(req, reply)) return;
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return reply.code(400).send({ error: "ID inválido." });
    const [user] = await db.select({ id: users.id, email: users.email, createdAt: users.createdAt }).from(users).where(eq(users.id, id.data));
    if (!user) return reply.code(404).send({ error: "Cadastro não encontrado." });
    const [profile, address, roles, driver, passenger, links] = await Promise.all([
      db.query.profiles.findFirst({ where: eq(profiles.userId, id.data) }),
      db.query.userAddresses.findFirst({ where: eq(userAddresses.userId, id.data) }),
      db.select({ role: userRoles.roleCode }).from(userRoles).where(eq(userRoles.userId, id.data)),
      db.query.driverProfiles.findFirst({ where: eq(driverProfiles.userId, id.data) }),
      db.query.passengerProfiles.findFirst({ where: eq(passengerProfiles.userId, id.data) }),
      db.select({ vehicle: vehicles }).from(driverVehicles).innerJoin(vehicles, eq(vehicles.id, driverVehicles.vehicleId))
        .where(and(eq(driverVehicles.driverId, id.data), isNull(vehicles.archivedAt))),
    ]);
    const ids = links.map(l => l.vehicle.id);
    const categories = ids.length ? await db.select().from(vehicleCategories).where(inArray(vehicleCategories.vehicleId, ids)) : [];
    return { ...user, profile: profile || null, address: address || null, roles: roles.map(r => r.role),
      driver: driver ? { approval: driver.approval, archivedAt: driver.archivedAt, licenseCategory: driver.licenseCategory, licenseExpiresAt: driver.licenseExpiresAt,
        licenseNumber: driver.licenseNumber, hasEar: driver.hasEar, hasDrivingExperience: driver.hasDrivingExperience,
        previousApps: driver.previousApps, experienceMonths: driver.experienceMonths } : null,
      passenger: passenger ? { archivedAt: passenger.archivedAt } : null,
      vehicles: links.filter(l => !l.vehicle.archivedAt).map(l => ({ ...l.vehicle, categories: categories.filter(c => c.vehicleId === l.vehicle.id).map(c => c.categoryCode) })) };
  });
  app.post("/admin/registrations", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Dados inválidos." });
    const b = parsed.data;
    if (!clerkClient) return reply.code(503).send({ error: "Clerk indisponível para criar contas móveis." });
    let identity;
    try {
      const { data } = await clerkClient.users.getUserList({ emailAddress: [b.email], limit: 100 });
      const matches = data.filter(u => u.emailAddresses.some(e => e.emailAddress.toLowerCase() === b.email && e.verification?.status === "verified"));
      if (matches.length > 1 || (data.length && !matches.length)) return reply.code(409).send({ error: "E-mail existente sem verificação ou ambíguo." });
      if (matches.length) identity = matches[0];
      else {
        if (!b.password) return reply.code(400).send({ error: "Informe uma senha inicial para uma conta nova." });
        const [firstName, ...rest] = b.name.split(/\s+/);
        identity = await clerkClient.users.createUser({ emailAddress: [b.email], password: b.password, firstName, lastName: rest.join(" ") || undefined });
      }
    } catch { return reply.code(502).send({ error: "Não foi possível criar ou localizar a conta no Clerk." }); }
    const [account] = await db.insert(users).values({ clerkUserId: identity.id, email: b.email })
      .onConflictDoUpdate({ target: users.clerkUserId, set: { email: b.email, updatedAt: new Date() } }).returning({ id: users.id });
    if (await protectedTarget(account.id)) return reply.code(409).send({ error: "Conta administrativa não pode ser alterada por este formulário." });
    const id = account.id;
    const existingProfile = await db.query.profiles.findFirst({ where: eq(profiles.userId, id) });
    await db.insert(profiles).values({ userId: id, fullName: b.name, birthDate: b.birthDate, phone: b.phone, avatarUrl: b.avatarUrl })
      .onConflictDoNothing();
    if (b.address && !existingProfile) await db.insert(userAddresses).values({ userId: id, ...b.address })
      .onConflictDoUpdate({ target: userAddresses.userId, set: { ...b.address, updatedAt: new Date() } });
    for (const role of [...new Set(b.roles)]) {
      if (role === "driver") await db.insert(driverProfiles).values({ userId: id,
        licenseCategory: b.licenseCategory, licenseExpiresAt: b.licenseExpiresAt, licenseNumber: b.licenseNumber,
        hasEar: b.hasEar, hasDrivingExperience: b.hasDrivingExperience, previousApps: b.previousApps, experienceMonths: b.experienceMonths }).onConflictDoUpdate({ target: driverProfiles.userId, set: { archivedAt: null, approval: "pending", updatedAt: new Date() }, setWhere: isNotNull(driverProfiles.archivedAt) });
      else await db.insert(passengerProfiles).values({ userId: id }).onConflictDoUpdate({ target: passengerProfiles.userId, set: { archivedAt: null } });
      await db.insert(userRoles).values({ userId: id, roleCode: role }).onConflictDoNothing();
    }
    await audit(admin.id, id, "registration.create");
    return reply.code(201).send({ id });
  });
  app.patch<{ Params: { id: string } }>("/admin/registrations/:id", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const id = idSchema.safeParse(req.params.id), b = updateSchema.safeParse(req.body);
    if (!id.success || !b.success) return reply.code(400).send({ error: "Dados inválidos." });
    if (await protectedTarget(id.data)) return reply.code(403).send({ error: "Conta administrativa protegida." });
    const user = await db.query.users.findFirst({ where: eq(users.id, id.data) });
    if (!user) return reply.code(404).send({ error: "Cadastro não encontrado." });
    const driverFields = ["licenseCategory", "licenseExpiresAt", "licenseNumber", "hasEar", "hasDrivingExperience", "previousApps", "experienceMonths"] as const;
    const updateDriver = b.data.approval !== undefined || driverFields.some(key => b.data[key] !== undefined);
    if (updateDriver) {
      const driver = await db.query.driverProfiles.findFirst({ where: eq(driverProfiles.userId, id.data) });
      if (!driver || driver.archivedAt) return reply.code(409).send({ error: "Perfil de motorista ativo não encontrado." });
    }
    await db.insert(profiles).values({ userId: id.data, fullName: b.data.name, birthDate: b.data.birthDate, phone: b.data.phone, avatarUrl: b.data.avatarUrl })
      .onConflictDoUpdate({ target: profiles.userId, set: { fullName: b.data.name, birthDate: b.data.birthDate, phone: b.data.phone, avatarUrl: b.data.avatarUrl, updatedAt: new Date() } });
    if (b.data.address) await db.insert(userAddresses).values({ userId: id.data, ...b.data.address })
      .onConflictDoUpdate({ target: userAddresses.userId, set: { ...b.data.address, updatedAt: new Date() } });
    if (updateDriver) {
      await db.update(driverProfiles).set({ approval: b.data.approval, licenseCategory: b.data.licenseCategory, licenseExpiresAt: b.data.licenseExpiresAt,
        licenseNumber: b.data.licenseNumber, hasEar: b.data.hasEar, hasDrivingExperience: b.data.hasDrivingExperience,
        previousApps: b.data.previousApps, experienceMonths: b.data.experienceMonths, updatedAt: new Date() }).where(eq(driverProfiles.userId, id.data));
    }
    await audit(admin.id, id.data, "registration.update");
    return { ok: true };
  });
  app.delete<{ Params: { id: string; role: string } }>("/admin/registrations/:id/roles/:role", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const id = idSchema.safeParse(req.params.id), role = roleSchema.safeParse(req.params.role);
    if (!id.success || !role.success || !confirmation.safeParse(req.body).success) return reply.code(400).send({ error: "Confirmação inválida." });
    if (await protectedTarget(id.data)) return reply.code(403).send({ error: "Conta administrativa protegida." });
    const [activeTrip] = await db.select({ id: trips.id }).from(trips).where(and(
      role.data === "driver" ? eq(trips.driverUserId, id.data) : eq(trips.userId, id.data),
      inArray(trips.status, ["requested", "searching_driver", "driver_found", "driver_en_route", "in_progress"]),
    )).limit(1);
    if (activeTrip) return reply.code(409).send({ error: "Cadastro com corrida em andamento ou pendente." });
    if (role.data === "driver") {
      await db.update(driverProfiles).set({ archivedAt: new Date(), approval: "suspended", updatedAt: new Date() }).where(eq(driverProfiles.userId, id.data));
      await db.delete(driverAvailability).where(eq(driverAvailability.userId, id.data));
    } else await db.update(passengerProfiles).set({ archivedAt: new Date() }).where(eq(passengerProfiles.userId, id.data));
    await db.delete(userRoles).where(and(eq(userRoles.userId, id.data), eq(userRoles.roleCode, role.data)));
    await audit(admin.id, id.data, "registration.archive." + role.data);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/admin/registrations/:id/vehicles", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const id = idSchema.safeParse(req.params.id), b = vehicleSchema.safeParse(req.body);
    if (!id.success || !b.success || !await validCategories(b.data.categories)) return reply.code(400).send({ error: "Veículo ou categorias inválidos." });
    if (await protectedTarget(id.data)) return reply.code(403).send({ error: "Conta administrativa protegida." });
    const driver = await db.query.driverProfiles.findFirst({ where: eq(driverProfiles.userId, id.data) });
    if (!driver || driver.archivedAt) return reply.code(409).send({ error: "Motorista ativo não encontrado." });
    const existing = await db.query.vehicles.findFirst({ where: eq(vehicles.plate, b.data.plate) });
    if (existing) return reply.code(409).send({ error: "Placa já cadastrada. Use a opção de vincular veículo existente." });
    const [vehicle] = await db.insert(vehicles).values({ plate: b.data.plate, model: b.data.model, color: b.data.color, year: b.data.year }).returning();
    await db.insert(vehicleCategories).values([...new Set(b.data.categories)].map(categoryCode => ({ vehicleId: vehicle.id, categoryCode })));
    await db.insert(driverVehicles).values({ driverId: id.data, vehicleId: vehicle.id });
    await syncPrimaryVehicle(id.data);
    await audit(admin.id, id.data, "vehicle.create");
    return reply.code(201).send({ id: vehicle.id });
  });
  app.post<{ Params: { id: string; vehicleId: string } }>("/admin/registrations/:id/vehicles/:vehicleId", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const id = idSchema.safeParse(req.params.id), vehicle = idSchema.safeParse(req.params.vehicleId);
    if (!id.success || !vehicle.success || !confirmation.safeParse(req.body).success) return reply.code(400).send({ error: "Dados inválidos." });
    if (await protectedTarget(id.data)) return reply.code(403).send({ error: "Conta administrativa protegida." });
    const d = await db.query.driverProfiles.findFirst({ where: eq(driverProfiles.userId, id.data) });
    const v = await db.query.vehicles.findFirst({ where: eq(vehicles.id, vehicle.data) });
    if (!d || d.archivedAt || !v || v.archivedAt) return reply.code(404).send({ error: "Motorista ou veículo não encontrado." });
    await db.insert(driverVehicles).values({ driverId: id.data, vehicleId: vehicle.data }).onConflictDoNothing();
    await syncPrimaryVehicle(id.data);
    await audit(admin.id, id.data, "vehicle.link");
    return { ok: true };
  });
  app.delete<{ Params: { id: string; vehicleId: string } }>("/admin/registrations/:id/vehicles/:vehicleId", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const id = idSchema.safeParse(req.params.id), vehicle = idSchema.safeParse(req.params.vehicleId);
    if (!id.success || !vehicle.success || !confirmation.safeParse(req.body).success) return reply.code(400).send({ error: "Dados inválidos." });
    if (await protectedTarget(id.data)) return reply.code(403).send({ error: "Conta administrativa protegida." });
    await db.delete(driverVehicles).where(and(eq(driverVehicles.driverId, id.data), eq(driverVehicles.vehicleId, vehicle.data)));
    await syncPrimaryVehicle(id.data);
    await audit(admin.id, id.data, "vehicle.unlink");
    return { ok: true };
  });
  app.post("/admin/vehicles", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const b = vehicleSchema.safeParse(req.body);
    if (!b.success || !await validCategories(b.data.categories)) return reply.code(400).send({ error: "Veículo ou categorias inválidos." });
    const existing = await db.query.vehicles.findFirst({ where: eq(vehicles.plate, b.data.plate) });
    if (existing) return reply.code(409).send({ error: "Placa já cadastrada." });
    const id = randomUUID();
    await db.batch([
      db.insert(vehicles).values({ id, plate: b.data.plate, model: b.data.model, color: b.data.color, year: b.data.year }),
      db.insert(vehicleCategories).values([...new Set(b.data.categories)].map(categoryCode => ({ vehicleId: id, categoryCode }))),
      audit(admin.id, id, "vehicle.create"),
    ]);
    return reply.code(201).send({ id });
  });
  app.patch<{ Params: { id: string } }>("/admin/vehicles/:id", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const id = idSchema.safeParse(req.params.id), b = vehicleSchema.safeParse(req.body);
    if (!id.success || !b.success || !await validCategories(b.data.categories)) return reply.code(400).send({ error: "Dados inválidos." });
    const v = await db.query.vehicles.findFirst({ where: eq(vehicles.id, id.data) });
    if (!v || v.archivedAt) return reply.code(404).send({ error: "Veículo não encontrado." });
    const duplicate = await db.query.vehicles.findFirst({ where: eq(vehicles.plate, b.data.plate) });
    if (duplicate && duplicate.id !== id.data) return reply.code(409).send({ error: "Placa já cadastrada." });
    await db.batch([
      db.update(vehicles).set({ plate: b.data.plate, model: b.data.model, color: b.data.color, year: b.data.year }).where(eq(vehicles.id, id.data)),
      db.delete(vehicleCategories).where(eq(vehicleCategories.vehicleId, id.data)),
      db.insert(vehicleCategories).values([...new Set(b.data.categories)].map(categoryCode => ({ vehicleId: id.data, categoryCode }))),
      audit(admin.id, id.data, "vehicle.update"),
    ]);
    await syncVehicleDrivers(id.data);
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/admin/vehicles/:id", async (req, reply) => {
    const admin = await authorizeAdmin(req, reply); if (!admin) return;
    const id = idSchema.safeParse(req.params.id);
    if (!id.success || !confirmation.safeParse(req.body).success) return reply.code(400).send({ error: "Dados inválidos." });
    await db.update(vehicles).set({ archivedAt: new Date() }).where(eq(vehicles.id, id.data));
    await syncVehicleDrivers(id.data);
    await audit(admin.id, id.data, "vehicle.archive");
    return { ok: true };
  });
  app.get("/admin/vehicles", async (req, reply) => {
    if (!await authorizeAdmin(req, reply)) return;
    const parsed = z.object({ search: z.string().trim().max(100).default(""),
      page: z.coerce.number().int().min(1).max(100000).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(10),
      plate: z.string().max(20).optional() }).safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: "Consulta inválida." });
    const q = parsed.data;
    const plate = q.plate?.replace(/[^a-z0-9]/gi, "").toUpperCase();
    const filter = and(isNull(vehicles.archivedAt), plate ? eq(vehicles.plate, plate) :
      q.search ? ilike(vehicles.plate, `%${q.search.replace(/[^a-z0-9]/gi, "").toUpperCase()}%`) : undefined);
    const [rows, totals] = await Promise.all([
      db.select().from(vehicles).where(filter).limit(q.limit).offset((q.page - 1) * q.limit),
      db.select({ total: count() }).from(vehicles).where(filter),
    ]);
    const categories = rows.length ? await db.select().from(vehicleCategories)
      .where(inArray(vehicleCategories.vehicleId, rows.map(v => v.id))) : [];
    return { data: rows.map(v => ({ ...v, categories: categories.filter(c => c.vehicleId === v.id).map(c => c.categoryCode) })),
      pagination: { total: totals[0]?.total ?? 0, page: q.page, limit: q.limit } };
  });
}
