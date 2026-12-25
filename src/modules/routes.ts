import { registerAdminAppContent } from "./users/admin-app-content.js";
import { registerAdminDriverKyc } from "./users/admin-driver-kyc.js";
import { registerAdminLocations } from "./users/admin-locations.js";
import { registerAdminManagement } from "./users/admin-registration-management.js";
import { registerAdminDirectoryRoutes } from "./users/admin-directory.js";
import { registerAdminSessionRoutes } from "./users/admin-session.js";
import { registerDispatchRoutes } from "./dispatch/routes.js";
import { registerRoleRoutes } from "./users/roles.js";
import type { FastifyInstance } from "fastify";
import { dbConfigured } from "../db/index.js";
import { registerMeRoutes } from "./users/routes.js";
import { registerTripsRoutes } from "./trips/routes.js";
import { registerWalletRoutes } from "./wallets/routes.js";
import { registerSavedPlacesRoutes } from "./saved-places/routes.js";
import { registerMapsRoutes } from "./maps/routes.js";
import { registerPaymentsRoutes } from "./payments/routes.js";

export async function registerRoutes(app: FastifyInstance) {
  app.get("/health", async () => ({ ok: true, service: "ultradriver-api", db: dbConfigured }));

  await app.register(registerAdminSessionRoutes);
  await app.register(registerAdminDirectoryRoutes);
  await app.register(registerAdminManagement);
  await app.register(registerAdminDriverKyc);
  await app.register(registerAdminLocations);
  await app.register(registerAdminAppContent);
  await app.register(registerMeRoutes);
  await app.register(registerRoleRoutes);
  await app.register(registerDispatchRoutes);
  await app.register(registerTripsRoutes);
  await app.register(registerWalletRoutes);
  await app.register(registerSavedPlacesRoutes);
  await app.register(registerMapsRoutes);
  await app.register(registerPaymentsRoutes);
}
