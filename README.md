# Ultra Driver Backend (API)

API independente do ecossistema Ultra Driver.

- **Backend (este repo):** https://github.com/lidierynascimento/ultradriver-backend.git
- **Mobile:** https://github.com/lidierynascimento/ultradriver-app.git

## Stack
- Node.js + TypeScript (strict) + Fastify
- Neon PostgreSQL + Drizzle ORM/Kit
- Clerk Backend SDK (validação de token Bearer)
- Zod, Vitest

## Estrutura
```
src/
  app.ts server.ts
  config/
  db/ (index.ts, schema/index.ts)
  middleware/auth.ts
  modules/ (users, profiles(sync), trips, wallets, payments, saved-places, maps)
  services/
drizzle/          # migrations geradas
tests/
```

## Configuração
```bash
cp .env.example .env
npm install
```
Preencha `.env`:
- `DATABASE_URL` (Neon) – **somente backend**
- `CLERK_SECRET_KEY` / `CLERK_PUBLISHABLE_KEY`
- `CLERK_WEBHOOK_SECRET` (se usar webhooks)
- `GOOGLE_MAPS_API_KEY` (chave de servidor: Routes/Places/Geocoding, restrita por IP)
- `PORT`, `NODE_ENV`, `CORS_ORIGIN`

## Banco (Neon + Drizzle)
```bash
npm run db:generate   # gera migrations em /drizzle
npm run db:migrate    # aplica migrations
```
Schema: `users`, `profiles`, `trips`, `trip_status_history`, `wallets`, `wallet_transactions`, `payment_methods`, `saved_places`.
- Usuários vinculados a `clerk_user_id` (único). Perfil/carteira criados de forma idempotente no primeiro acesso/sync.
- Valores monetários em centavos inteiros.
- Não executa migrations destrutivas automaticamente em produção.

## Execução
```bash
npm run dev     # watch (tsx)
npm run build && npm start
```
Health: `GET /health`

## Endpoints
- `GET /health`
- `GET /me` `PATCH /me` `POST /me/sync` (idempotente)
- `GET /trips` `POST /trips` `GET /trips/:id` `POST /trips/:id/cancel` `POST /trips/:id/demo-advance` (dev)
- `POST /maps/estimate` `GET /maps/places` `POST /maps/route`
- `GET /wallet` `GET /wallet/transactions`
- `GET /saved-places` `POST /saved-places` `DELETE /saved-places/:id`
- `GET /payments/methods`

## Segurança
- Auth: `Authorization: Bearer <token Clerk>` validado via Clerk SDK.
- Autorização por proprietário do recurso em todas as rotas privadas.
- Preço calculado no servidor (não confia no cliente).
- Rate limit, CORS, logs sem tokens/dados sensíveis.
- Sem `DATABASE_URL`/`CLERK_SECRET_KEY` no mobile.

## Testes / qualidade
```bash
npm run lint        # typecheck
npm run typecheck
npm test            # vitest
```

## Configurações pendentes (externas)
- `DATABASE_URL` do Neon + executar migrations.
- Chaves Clerk (secret/publishable) e Native API habilitada.
- `GOOGLE_MAPS_API_KEY` de servidor (Routes/Places) restrita por IP.
- Webhook Clerk (opcional) com `CLERK_WEBHOOK_SECRET` e tratamento idempotente (base preparada).

## Notas
- Demonstração de progressão de viagem disponível apenas fora de produção (`/trips/:id/demo-advance`).
- Pagamentos reais não implementados; estrutura preparada.
