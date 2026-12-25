import { and, eq, isNull } from "drizzle-orm";
import { db } from "../../db/index.js";
import { driverVehicles, driverProfiles, vehicles } from "../../db/schema/index.js";

// Keep the legacy mobile/dispatch primary vehicle fields aligned with links.
export async function syncPrimaryVehicle(driverId: string) {
  const driver = await db.query.driverProfiles.findFirst({ where: eq(driverProfiles.userId, driverId) });
  if (!driver) return;
  const linked = await db.select({ model: vehicles.model, plate: vehicles.plate }).from(driverVehicles)
    .innerJoin(vehicles, eq(vehicles.id, driverVehicles.vehicleId))
    .where(and(eq(driverVehicles.driverId, driverId), isNull(vehicles.archivedAt)))
    .orderBy(vehicles.createdAt, vehicles.id);
  const normalized = driver.vehiclePlate?.replace(/[^a-z0-9]/gi, "").toUpperCase();
  const primary = linked.find(v => v.plate === normalized) || linked[0];
  await db.update(driverProfiles).set({ vehicleModel: primary?.model ?? null, vehiclePlate: primary?.plate ?? null, updatedAt: new Date() })
    .where(eq(driverProfiles.userId, driverId));
}
export async function syncVehicleDrivers(vehicleId: string) {
  const links = await db.select({ id: driverVehicles.driverId }).from(driverVehicles).where(eq(driverVehicles.vehicleId, vehicleId));
  await Promise.all(links.map(link => syncPrimaryVehicle(link.id)));
}
