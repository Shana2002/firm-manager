# Project: Firm Manager

## Stack

React + TypeScript (Vite), Expo (React Native), NestJS, PostgreSQL + Auth + Storage (self-hosted Supabase), Redis + BullMQ. pnpm monorepo.

## Commands

- `pnpm dev` — start Docker Compose, build shared, and run API/web/mobile
- `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm build`
- `pnpm db:up` / `pnpm db:down` / `pnpm db:reset`
- `pnpm supabase:start` / `pnpm supabase:stop`
- `pnpm test:rls` — Phase 1 pgTAP suite
- `pnpm test:posting` — Phase 2 journal/posting integration, RLS, concurrency, and property tests

## Structure

`apps/api`, `apps/web`, `apps/mobile`, `packages/shared`, `supabase/migrations`, `docs/`

## Hard rules

1. Money = `numeric(14,2)` in Postgres and `decimal.js` in code. Never JS floats.
2. Only the posting engine writes `journal_entries` and `journal_lines`.
3. Posted entries are immutable. Correct with reversal entries.
4. Every tenant table has `organization_id` (or an explicit firm-root exception), an RLS policy, and an RLS test.
5. Migrations are forward-only; never edit an applied migration.
6. Public API changes must be additive within `/v1`.
7. Never touch production data or secrets. Local development only.
8. Tenant-scoped API requests must use the non-superuser `authenticator` login role and `SET LOCAL role authenticated`, never `service_role` or the `postgres` owner. `SUPABASE_ADMIN_DATABASE_URL` is test-only.

## Conventions

- TypeScript strict; zod schemas shared from `packages/shared`.
- NestJS: one module per domain, DTO validation on every endpoint.
- Tests live beside source as `*.spec.ts`; money logic requires tests before merge.
- Follow the project design tokens and color palette for UI.

## Workflow

Plan first for any task touching database, auth, or posting. Run `pnpm lint && pnpm typecheck && pnpm test` before finishing. Database changes also need `pnpm test:rls` and `pnpm test:posting` with the Supabase stack running.
