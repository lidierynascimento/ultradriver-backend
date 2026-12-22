CREATE TABLE "permissions" (
	"code" text PRIMARY KEY NOT NULL,
	"description" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role_code" text NOT NULL,
	"permission_code" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_roles" (
	"user_id" uuid NOT NULL,
	"role_code" text NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_code_roles_code_fk" FOREIGN KEY ("role_code") REFERENCES "public"."roles"("code") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_code_permissions_code_fk" FOREIGN KEY ("permission_code") REFERENCES "public"."permissions"("code") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_code_roles_code_fk" FOREIGN KEY ("role_code") REFERENCES "public"."roles"("code") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "role_permissions_pk_idx" ON "role_permissions" USING btree ("role_code","permission_code");--> statement-breakpoint
CREATE UNIQUE INDEX "user_roles_pk_idx" ON "user_roles" USING btree ("user_id","role_code");--> statement-breakpoint
INSERT INTO roles (code, name) VALUES
 ('admin', 'Administrador'), ('driver', 'Motorista'), ('passenger', 'Passageiro')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO permissions (code, description) VALUES
 ('admin:access', 'Acessar funcionalidades administrativas'),
 ('roles:manage', 'Gerenciar atribuições de papéis'),
 ('passenger:request_trip', 'Solicitar viagens como passageiro'),
 ('driver:accept_trip', 'Aceitar viagens como motorista aprovado')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role_code, permission_code) VALUES
 ('admin', 'admin:access'), ('admin', 'roles:manage'),
 ('passenger', 'passenger:request_trip'), ('driver', 'driver:accept_trip')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO user_roles (user_id, role_code)
SELECT user_id, 'passenger' FROM passenger_profiles
UNION ALL
SELECT user_id, 'driver' FROM driver_profiles
ON CONFLICT DO NOTHING;
