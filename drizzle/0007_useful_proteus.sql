CREATE TABLE "admin_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"target_id" uuid,
	"action" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "driver_vehicles" (
	"driver_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_categories" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_addresses" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"postal_code" text,
	"street" text,
	"number" text,
	"complement" text,
	"neighborhood" text,
	"city" text,
	"state" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vehicle_categories" (
	"vehicle_id" uuid NOT NULL,
	"category_code" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plate" text NOT NULL,
	"model" text NOT NULL,
	"color" text,
	"year" integer,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "passenger_profiles" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admin_audit" ADD CONSTRAINT "admin_audit_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_vehicles" ADD CONSTRAINT "driver_vehicles_driver_id_users_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_vehicles" ADD CONSTRAINT "driver_vehicles_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_addresses" ADD CONSTRAINT "user_addresses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_categories" ADD CONSTRAINT "vehicle_categories_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_categories" ADD CONSTRAINT "vehicle_categories_category_code_service_categories_code_fk" FOREIGN KEY ("category_code") REFERENCES "public"."service_categories"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "driver_vehicles_pair_idx" ON "driver_vehicles" USING btree ("driver_id","vehicle_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_categories_pair_idx" ON "vehicle_categories" USING btree ("vehicle_id","category_code");--> statement-breakpoint
CREATE UNIQUE INDEX "vehicles_plate_idx" ON "vehicles" USING btree ("plate");--> statement-breakpoint
INSERT INTO service_categories (code, name) VALUES
 ('ultra','Ultra'), ('popular','Popular'), ('premium','Premium'), ('mulher','Mulher'), ('pet','Pet')
 ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO vehicles (plate, model)
 SELECT DISTINCT ON (upper(regexp_replace(vehicle_plate, '[^A-Za-z0-9]', '', 'g')))
 upper(regexp_replace(vehicle_plate, '[^A-Za-z0-9]', '', 'g')),
 coalesce(nullif(vehicle_model, ''), 'Não informado')
 FROM driver_profiles
 WHERE upper(regexp_replace(vehicle_plate, '[^A-Za-z0-9]', '', 'g')) ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'
 ORDER BY upper(regexp_replace(vehicle_plate, '[^A-Za-z0-9]', '', 'g')), updated_at DESC
 ON CONFLICT (plate) DO NOTHING;
--> statement-breakpoint
INSERT INTO driver_vehicles (driver_id, vehicle_id)
 SELECT d.user_id, v.id FROM driver_profiles d JOIN vehicles v
 ON v.plate = upper(regexp_replace(d.vehicle_plate, '[^A-Za-z0-9]', '', 'g'))
 ON CONFLICT (driver_id, vehicle_id) DO NOTHING;
