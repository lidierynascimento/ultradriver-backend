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

## Passageiros e motoristas

O ID do Clerk identifica uma única conta em `users`. O perfil geral fica em
`profiles`, com papéis independentes em `passenger_profiles` e
`driver_profiles`. Uma pessoa pode ter os dois papéis.

- `POST /me/passenger` registra o passageiro autenticado.
- `POST /me/driver` registra o motorista autenticado com aprovação `pending`.
- `GET /me/roles` consulta os papéis e a aprovação.
- E-mail verificado e nome são sincronizados com o Clerk. A aprovação exige revisão administrativa.

A migration 0001 cria os perfis e associa como passageiros os usuários que já possuem viagens. Outros perfis são criados no acesso aos apps.

## Aplicar migrations no Neon

Faça backup ou crie uma branch do Neon para testar. Verifique o histórico em
`drizzle.__drizzle_migrations` e a existência das tabelas antes de aplicar.
Se as tabelas antigas foram criadas manualmente sem histórico Drizzle, faça a
reconciliação do histórico antes de executar a migration.

Com `DATABASE_URL` configurada no ambiente seguro do backend, execute uma única
vez, sem instâncias concorrentes

```bash
npm run db:migrate:runtime
```

A imagem Docker inclui o script e as migrations. Execute o comando em um
container de tarefa com a mesma variável do serviço. Em desenvolvimento também
é possível usar `npm run db:migrate` após `npm ci`. O deploy da API não executa
migrations automaticamente. Revise o SQL e valide a conexão antes do deploy da
nova API. Se uma migration falhar parcialmente, confira o estado do banco antes
de repetir.

A aprovação de motorista deve ser feita após análise por um administrador.
Não há endpoint público de aprovação nesta versão.

### Papéis e permissões

As migrations criam `roles`, `permissions`, `role_permissions` e `user_roles`.
Os papéis iniciais são `admin`, `driver` e `passenger`. O cadastro dos apps
atribui apenas passageiro ou motorista. A permissão de aceitar corridas exige
aprovação do motorista. `GET /me/permissions` retorna os acessos efetivos.
A criação de viagens exige `passenger:request_trip`.

Administradores devem ser atribuídos por um operador autorizado diretamente
no banco, usando o ID interno do usuário. Não exponha essa atribuição ao app.
As permissões administrativas estão cadastradas para uso em futuras rotas
protegidas por `requirePermission`.

Após conferir a conexão de destino e criar um ponto de recuperação, execute
`npm run db:migrate:runtime` no ambiente de cada banco. No EasyPanel, execute
com a `DATABASE_URL` de produção. O deploy do código sozinho não aplica migrations.
Se o histórico de migrations divergir do esquema existente, reconcilie-o antes
de executar em produção.

## Provisionar administrador

No backend, com CLERK_SECRET_KEY e DATABASE_URL da mesma instância de produção configuradas no ambiente:

1. `npm run admin:provision -- invite admin@ultradriver.com.br` solicita um convite ao Clerk se a conta ainda não existir.
2. O titular conclui o cadastro e verifica o e-mail no Clerk.
3. `npm run admin:provision -- grant admin@ultradriver.com.br` atribui o papel admin no Neon à conta verificada.

O comando é exclusivo do operador com acesso ao ambiente do backend. As migrations de papéis precisam estar aplicadas. Nenhuma senha deve ser colocada no repositório.

## Gestão administrativa de cadastros

Execute as migrations no banco de produção antes de liberar a versão do painel:

```bash
npm run db:migrate:runtime
```

As migrations 0007–0009 criam endereços, veículos, vínculos, categorias, auditoria, cidades e franquias. A 0007 migra placas válidas do perfil legado para vínculos; categorias devem ser escolhidas na central. O despacho respeita as categorias quando o motorista tem categorias configuradas. Sem categorias, preserva o comportamento legado.

O painel usa Cloudflare Access e o backend valida a permissão administrativa. Novas contas móveis são criadas no Clerk pelo backend após confirmação da titularidade do e-mail pelo operador. Contas existentes precisam ter e-mail verificado no Clerk. O arquivamento de um perfil preserva o histórico e impede novo cadastro desse perfil pelo aplicativo. Contas administrativas são protegidas neste módulo.
