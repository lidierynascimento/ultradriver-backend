import { pgTable, text, timestamp, uuid, integer, numeric, boolean, pgEnum, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";
import { relations, sql as drizzleSql } from "drizzle-orm";

export const tripStatusEnum = pgEnum("trip_status", [
  "requested",
  "searching_driver",
  "driver_found",
  "driver_en_route",
  "in_progress",
  "completed",
  "cancelled",
]);

export const transactionTypeEnum = pgEnum("transaction_type", ["credit", "debit", "refund", "ride_payment"]);
export const paymentMethodTypeEnum = pgEnum("payment_method_type", ["card", "pix", "cash", "wallet"]);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  clerkUserId: text("clerk_user_id").notNull(),
  email: text("email"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("users_clerk_user_id_idx").on(t.clerkUserId)]);

export const profiles = pgTable("profiles", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  fullName: text("full_name").notNull(),
  birthDate: text("birth_date"),
  phone: text("phone"),
  avatarUrl: text("avatar_url"),
  acceptedTermsAt: timestamp("accepted_terms_at", { withTimezone: true }),
  acceptedPrivacyAt: timestamp("accepted_privacy_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("profiles_user_id_idx").on(t.userId)]);

export const driverApprovalEnum = pgEnum("driver_approval", ["pending", "approved", "rejected", "suspended"]);

export const passengerProfiles = pgTable("passenger_profiles", {
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const driverProfiles = pgTable("driver_profiles", {
  licenseCategory: text("license_category"), licenseExpiresAt: text("license_expires_at"),
  licenseNumber: text("license_number"), hasEar: boolean("has_ear"),
  previousApps: text("previous_apps"), experienceMonths: integer("experience_months"),
  hasDrivingExperience: boolean("has_driving_experience"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  approval: driverApprovalEnum("approval").default("pending").notNull(),
  vehicleModel: text("vehicle_model"),
  vehiclePlate: text("vehicle_plate"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const savedPlaces = pgTable("saved_places", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  address: text("address").notNull(),
  latitude: numeric("latitude", { precision: 10, scale: 7 }).notNull(),
  longitude: numeric("longitude", { precision: 10, scale: 7 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("saved_places_user_id_idx").on(t.userId)]);

export const paymentMethods = pgTable("payment_methods", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: paymentMethodTypeEnum("type").notNull(),
  label: text("label").notNull(),
  brand: text("brand"),
  last4: text("last4"),
  isDefault: boolean("is_default").default(false).notNull(),
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("payment_methods_user_id_idx").on(t.userId)]);

export const wallets = pgTable("wallets", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  balanceCents: integer("balance_cents").default(0).notNull(),
  currency: text("currency").default("BRL").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("wallets_user_id_idx").on(t.userId)]);

export const walletTransactions = pgTable("wallet_transactions", {
  id: uuid("id").defaultRandom().primaryKey(),
  walletId: uuid("wallet_id").notNull().references(() => wallets.id, { onDelete: "cascade" }),
  type: transactionTypeEnum("type").notNull(),
  amountCents: integer("amount_cents").notNull(),
  description: text("description").notNull(),
  tripId: uuid("trip_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("wallet_transactions_wallet_id_idx").on(t.walletId)]);

export const trips = pgTable("trips", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: tripStatusEnum("status").default("requested").notNull(),
  originAddress: text("origin_address").notNull(),
  originLat: numeric("origin_lat", { precision: 10, scale: 7 }).notNull(),
  originLng: numeric("origin_lng", { precision: 10, scale: 7 }).notNull(),
  destinationAddress: text("destination_address").notNull(),
  destinationLat: numeric("destination_lat", { precision: 10, scale: 7 }).notNull(),
  destinationLng: numeric("destination_lng", { precision: 10, scale: 7 }).notNull(),
  category: text("category").notNull().default("ultra"),
  distanceMeters: integer("distance_meters"),
  durationSeconds: integer("duration_seconds"),
  priceCents: integer("price_cents"),
  currency: text("currency").default("BRL").notNull(),
  paymentMethodId: uuid("payment_method_id").references(() => paymentMethods.id),
  driverUserId: uuid("driver_user_id").references(() => users.id),
  driverName: text("driver_name"),
  driverVehicle: text("driver_vehicle"),
  driverPlate: text("driver_plate"),
  routePolyline: text("route_polyline"),
  isDemo: boolean("is_demo").default(false).notNull(),
  metadata: jsonb("metadata"),
  requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
}, (t) => [index("trips_user_id_idx").on(t.userId), index("trips_status_idx").on(t.status)]);

export const tripStatusHistory = pgTable("trip_status_history", {
  id: uuid("id").defaultRandom().primaryKey(),
  tripId: uuid("trip_id").notNull().references(() => trips.id, { onDelete: "cascade" }),
  status: tripStatusEnum("status").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("trip_status_history_trip_id_idx").on(t.tripId)]);

export const usersRelations = relations(users, ({ one, many }) => ({
  profile: one(profiles, { fields: [users.id], references: [profiles.userId] }),
  wallet: one(wallets, { fields: [users.id], references: [wallets.userId] }),
  trips: many(trips),
  paymentMethods: many(paymentMethods),
  savedPlaces: many(savedPlaces),
}));
export const tripsRelations = relations(trips, ({ one, many }) => ({
  user: one(users, { fields: [trips.userId], references: [users.id] }),
  statusHistory: many(tripStatusHistory),
}));
export const walletsRelations = relations(wallets, ({ one, many }) => ({
  user: one(users, { fields: [wallets.userId], references: [users.id] }),
  transactions: many(walletTransactions),
}));
export const walletTransactionsRelations = relations(walletTransactions, ({ one }) => ({
  wallet: one(wallets, { fields: [walletTransactions.walletId], references: [wallets.id] }),
}));

export const roles = pgTable("roles", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
});

export const permissions = pgTable("permissions", {
  code: text("code").primaryKey(),
  description: text("description").notNull(),
});

export const rolePermissions = pgTable("role_permissions", {
  roleCode: text("role_code").notNull().references(() => roles.code, { onDelete: "cascade" }),
  permissionCode: text("permission_code").notNull().references(() => permissions.code, { onDelete: "cascade" }),
}, (t) => [uniqueIndex("role_permissions_pk_idx").on(t.roleCode, t.permissionCode)]);

export const userRoles = pgTable("user_roles", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  roleCode: text("role_code").notNull().references(() => roles.code, { onDelete: "cascade" }),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("user_roles_pk_idx").on(t.userId, t.roleCode)]);

export const tripQuotes = pgTable("trip_quotes", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  originLat: numeric("origin_lat", { precision: 10, scale: 7 }).notNull(),
  originLng: numeric("origin_lng", { precision: 10, scale: 7 }).notNull(),
  destinationLat: numeric("destination_lat", { precision: 10, scale: 7 }).notNull(),
  destinationLng: numeric("destination_lng", { precision: 10, scale: 7 }).notNull(),
  category: text("category").notNull(),
  distanceMeters: integer("distance_meters").notNull(),
  durationSeconds: integer("duration_seconds").notNull(),
  priceCents: integer("price_cents").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
}, t => [index("trip_quotes_user_idx").on(t.userId)]);

export const driverAvailability = pgTable("driver_availability", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  onlineUntil: timestamp("online_until", { withTimezone: true }).notNull(),
});

export const tripRatings = pgTable("trip_ratings", {
  id: uuid("id").defaultRandom().primaryKey(),
  tripId: uuid("trip_id").notNull().references(() => trips.id, { onDelete: "cascade" }),
  reviewerId: uuid("reviewer_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  recipientId: uuid("recipient_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  rating: integer("rating").notNull(),
  comment: text("comment"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("trip_ratings_reviewer_idx").on(t.tripId, t.reviewerId)]);

export const tripOfferStatus = pgEnum("trip_offer_status", ["pending", "rejected", "expired", "accepted"]);
export const tripOffers = pgTable("trip_offers", {
  id: uuid("id").defaultRandom().primaryKey(),
  tripId: uuid("trip_id").notNull().references(() => trips.id, { onDelete: "cascade" }),
  driverId: uuid("driver_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: tripOfferStatus("status").default("pending").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [
  index("trip_offers_trip_driver_idx").on(t.tripId, t.driverId),
  uniqueIndex("trip_offers_pending_trip_idx").on(t.tripId).where(drizzleSql`${t.status} = 'pending'`),
  uniqueIndex("trip_offers_pending_driver_idx").on(t.driverId).where(drizzleSql`${t.status} = 'pending'`),
]);

export const userAddresses = pgTable("user_addresses", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  postalCode: text("postal_code"), street: text("street"), number: text("number"),
  complement: text("complement"), neighborhood: text("neighborhood"), city: text("city"), state: text("state"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
export const serviceCategories = pgTable("service_categories", {
  code: text("code").primaryKey(), name: text("name").notNull(),
  imageUrl: text("image_url"), categoryFeeBps: integer("category_fee_bps").default(0).notNull(),
  cancellationFeeCents: integer("cancellation_fee_cents").default(0).notNull(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
});
export const vehicles = pgTable("vehicles", {
  id: uuid("id").defaultRandom().primaryKey(), plate: text("plate").notNull(),
  model: text("model").notNull(), color: text("color"), year: integer("year"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("vehicles_plate_idx").on(t.plate)]);
export const driverVehicles = pgTable("driver_vehicles", {
  driverId: uuid("driver_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  vehicleId: uuid("vehicle_id").notNull().references(() => vehicles.id, { onDelete: "cascade" }),
}, t => [uniqueIndex("driver_vehicles_pair_idx").on(t.driverId, t.vehicleId)]);
export const vehicleCategories = pgTable("vehicle_categories", {
  vehicleId: uuid("vehicle_id").notNull().references(() => vehicles.id, { onDelete: "cascade" }),
  categoryCode: text("category_code").notNull().references(() => serviceCategories.code),
}, t => [uniqueIndex("vehicle_categories_pair_idx").on(t.vehicleId, t.categoryCode)]);
export const adminAudit = pgTable("admin_audit", {
  id: uuid("id").defaultRandom().primaryKey(), actorId: uuid("actor_id").notNull().references(() => users.id),
  targetId: uuid("target_id"), action: text("action").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
export const cities = pgTable("cities", {
  id: uuid("id").defaultRandom().primaryKey(), name: text("name").notNull(), state: text("state").notNull(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
}, t => [uniqueIndex("cities_name_state_idx").on(t.name, t.state)]);
export const franchises = pgTable("franchises", {
  id: uuid("id").defaultRandom().primaryKey(), name: text("name").notNull(),
  cityId: uuid("city_id").notNull().references(() => cities.id),
  status: text("status").default("pending").notNull(), contactEmail: text("contact_email"),
  details: jsonb("details").$type<Record<string, string>>(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
});

export const driverKycEvents = pgTable("driver_kyc_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  driverId: uuid("driver_id").notNull().references(() => users.id),
  actorId: uuid("actor_id").notNull().references(() => users.id),
  action: text("action").notNull(), reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [index("driver_kyc_events_driver_idx").on(t.driverId, t.createdAt)]);

export const appContent = pgTable("app_content", {
  id: uuid("id").defaultRandom().primaryKey(),
  kind: text("kind").notNull(), audience: text("audience").notNull(),
  title: text("title").notNull(), body: text("body"), imageUrl: text("image_url").notNull(),
  linkUrl: text("link_url"), status: text("status").default("draft").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }), endsAt: timestamp("ends_at", { withTimezone: true }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [index("app_content_feed_idx").on(t.kind, t.status, t.audience)]);
