CREATE TYPE "public"."trip_offer_status" AS ENUM('pending', 'rejected', 'expired', 'accepted');--> statement-breakpoint
CREATE TABLE "trip_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trip_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"status" "trip_offer_status" DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "trip_offers" ADD CONSTRAINT "trip_offers_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_offers" ADD CONSTRAINT "trip_offers_driver_id_users_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trip_offers_trip_driver_idx" ON "trip_offers" USING btree ("trip_id","driver_id");--> statement-breakpoint
CREATE UNIQUE INDEX "trip_offers_pending_trip_idx" ON "trip_offers" USING btree ("trip_id") WHERE "status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "trip_offers_pending_driver_idx" ON "trip_offers" USING btree ("driver_id") WHERE "status" = 'pending';