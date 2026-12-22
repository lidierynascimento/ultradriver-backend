DROP INDEX "trip_offers_trip_driver_idx";--> statement-breakpoint
ALTER TABLE "trip_offers" ADD COLUMN "resolved_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "trip_offers_trip_driver_idx" ON "trip_offers" USING btree ("trip_id","driver_id");