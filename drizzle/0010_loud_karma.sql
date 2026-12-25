CREATE TABLE "driver_kyc_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "license_number" text;--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "has_ear" boolean;--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "previous_apps" text;--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "experience_months" integer;--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "has_driving_experience" boolean;--> statement-breakpoint
ALTER TABLE "driver_kyc_events" ADD CONSTRAINT "driver_kyc_events_driver_id_users_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_kyc_events" ADD CONSTRAINT "driver_kyc_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_kyc_events_driver_idx" ON "driver_kyc_events" USING btree ("driver_id","created_at");