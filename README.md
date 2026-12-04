# Firm Manager

Multi-organization accounting platform monorepo.

## Stack

- **Node 24 / pnpm 10**
- **API:** NestJS
- **Web:** React + Vite + TypeScript
- **Mobile:** React Native + Expo + TypeScript
- **Database/Auth/Storage:** self-hosted Supabase (Phase 1 tenancy + Phase 2 journal migrations are in `supabase/`)
- **Redis:** local Docker service

## Prerequisites

- Node 24 (`.nvmrc`)
- pnpm 10
- Docker Desktop

## Install

```bash
pnpm install
```

## One command

```bash
pnpm dev
```

`pnpm dev`:

1. starts Postgres 15 and Redis with Docker Compose;
2. builds `@firmmanger/shared`;
3. starts the API, web, and Expo dev servers in parallel.

| Service     | URL / port                     |
| ----------- | ------------------------------ |
| API health  | `http://localhost:3000/health` |
| Web         | `http://localhost:5173`        |
| Expo        | `http://localhost:8081`        |
| Postgres 15 | `localhost:54340`              |
| Redis       | `localhost:6379`               |

Stop the dev servers with `Ctrl+C`, then stop the containers:

```bash
pnpm db:down
```

### Two local data stacks

This repo has two deliberately separate local data stacks:

- `docker compose` Postgres 15 + Redis, started by `pnpm dev`.
- The Supabase local stack, started explicitly with `pnpm supabase:start`, on ports `54331–54337`. It owns its own Postgres and the Phase 1 Auth/RLS plus Phase 2 journal work.

The API's posting engine connects to the **Supabase local Postgres** through `SUPABASE_DATABASE_URL` using the non-superuser `authenticator` login role; it is not exposed over HTTP yet because the auth guard is still pending. Tests use `SUPABASE_ADMIN_DATABASE_URL` only for fixture setup and direct negative SQL. The local Supabase pooler is enabled on `54339`; its tenant is `pooler-dev`, so a production-shaped pooler URL is `postgresql://authenticator.pooler-dev:postgres@127.0.0.1:54339/postgres` (see `SUPABASE_POOLER_URL`). The Docker Compose Postgres 15 remains a separate local service.

## Checks

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

These are the same checks CI runs on every pull request. The posting integration/property/concurrency suite is separate because it needs the local Supabase DB:

```bash
pnpm test:posting
```

## Database commands

```bash
# Docker Compose Postgres 15 + Redis
pnpm db:up
pnpm db:down
pnpm db:reset

# Supabase local stack (Auth/Storage/RLS/journal)
pnpm supabase:start
pnpm dlx supabase@latest db reset   # apply Phase 1 + Phase 2 migrations
pnpm test:rls                       # Phase 1 pgTAP suite
pnpm test:posting                   # Phase 2 journal/posting suite
pnpm supabase:stop
```

`pnpm test:rls` runs the Phase 1 pgTAP suite inside the local Supabase database container and expects a freshly seeded database. `pnpm test:posting` runs the Phase 2 Vitest integration, concurrency, RLS, and fast-check property tests against `SUPABASE_DATABASE_URL`.

## Structure

```
apps/api        NestJS API
apps/web        Vite React web app
apps/mobile     Expo React Native app
packages/shared shared types, zod schemas, constants
supabase/       Phase 1+2 migrations, pgTAP tests, local config
docs/           decisions and API notes (to be added)
```

## Environment

Copy `.env.example` to `.env` when you need to override ports or URLs. `.env` is ignored.
