ALTER TABLE "driver_profiles" ADD COLUMN "license_category" text;--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "license_expires_at" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "birth_date" text;