ALTER TABLE "service_categories" ADD COLUMN "image_url" text;--> statement-breakpoint
ALTER TABLE "service_categories" ADD COLUMN "category_fee_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "service_categories" ADD COLUMN "cancellation_fee_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "service_categories" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
INSERT INTO service_categories (code, name) VALUES ('moto', 'Moto'), ('entregas', 'Entregas') ON CONFLICT (code) DO NOTHING;
