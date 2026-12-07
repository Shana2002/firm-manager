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

The API's posting engine connects to the **Supabase local Postgres** through `SUPABASE_DATABASE_URL` using the non-superuser `authenticator` login role. Authenticated accountant routes are exposed under `/api`; Supabase access tokens are verified with the local JWKS. Tests use `SUPABASE_ADMIN_DATABASE_URL` only for fixture setup and direct negative SQL. The local Supabase pooler is enabled on `54339`; its tenant is `pooler-dev`, so a production-shaped pooler URL is `postgresql://authenticator.pooler-dev:postgres@127.0.0.1:54339/postgres` (see `SUPABASE_POOLER_URL`). The Docker Compose Postgres 15 remains a separate local service.

## Accountant web

The web app at `http://localhost:5173` includes:

- Supabase email/password sign-in and sign-up
- Firm and first-organization onboarding
- Chart-of-accounts template seeding
- Fiscal-year creation and period close/reopen
- Opening-balance and voucher entry
- Trial balance, day book, general ledger, and reversal controls
- Team invitations (firm owners/org admins) and one-time accept links
- Client portal: submit expenses/income with receipt images and track status
- Accountant Inbox: review, approve/reject/request info, and record payments

The API exposes authenticated routes under `/api`; it verifies Supabase access
tokens with the local JWKS. For local auth, `.env` contains the JWKS copied from
the auth container. If Supabase rotates the signing key, refresh it with:

```bash
docker exec supabase_auth_firmmanger wget -qO- http://127.0.0.1:9999/.well-known/jwks.json
```

Set `SUPABASE_JWKS` to that JSON (local) or `SUPABASE_JWKS_URL`/`SUPABASE_JWT_ISSUER`
(production). Local email confirmations are disabled, so a new account can sign
in immediately.

## Invitations and mobile

The Team tab lets a firm owner or organization admin invite someone by email. The API
uses the existing security-definer invitation RPCs and returns the raw token exactly once;
the web app shows a `/?invite=<token>` link to copy and send. Email delivery is not wired
up yet. The invited person must sign in or sign up with that exact email, then accept the
invitation on the web. Only a firm owner can invite roles other than `org_user`; an
organization admin can invite only `org_user`.

The Expo app supports sign-in, organization selection, and an empty organization home. It
accepts invitations on the web first, then logs in. Expo reads `apps/mobile/.env`, not the
monorepo root, so copy the example and restart Metro after changing it:

```bash
cp apps/mobile/.env.example apps/mobile/.env
# Android emulator: EXPO_PUBLIC_* URLs use 10.0.2.2 to reach the host.
# Physical device: use the host LAN IP, and make sure the host firewall allows 3000/54331.
pnpm --filter @firmmanger/mobile dev   # native (Expo Go / emulator)
pnpm --filter @firmmanger/mobile web   # Expo web at http://localhost:8081
```

The mobile app also runs in a desktop browser through React Native Web. `10.0.2.2` is
mapped to `127.0.0.1` on web automatically, so the same `.env` values work in a browser;
only native emulators need `10.0.2.2`.

## Billing

Phase 4 adds the receivables/payables sub-ledger from the **Billing** tab (firm owners and
accountants):

- customers/vendors and line-level tax codes;
- sales invoices and purchase bills with due dates, gapless document numbers, and tax;
- credit and debit notes, with applications against open invoices/bills;
- receipts/payments allocated across multiple documents, partial payments, and
  overpayments kept as unallocated credit;
- current aged receivables/payables, reconciled to the AR/AP control accounts with any
  unreconciled control-account movements shown explicitly.

Issuing a document calls the posting engine; issued documents are immutable. Only drafts can
be voided — use credit/debit notes for issued corrections. PDFs/email, recurring invoices,
the simple Money in/out UI, and party statements/opening balances remain follow-ups.

## Financial reports

The Reports tab now includes a financial-report switcher:

- per-org dashboard cards and a firm-owner organization overview;
- profit and loss with a comparison period;
- balance sheet with derived prior/current earnings and a balanced indicator;
- direct cash flow with opening/closing cash, operating/investing/financing, and explicit
  transfer/other rows;
- expense-by-account, party statements with opening/running balances, and ledger statements
  with opening balances;
- the existing trial balance, day book, and raw general ledger remain available.

Reports use `can_read_journal` (firm owner, assigned firm accountant, or org admin); clients
do not see financial reports. PDF/Excel exports and Redis caching are deferred follow-ups.

## Collections

Phase 3 adds the client-to-accountant flow:

1. A client (`org_user`) or staff member submits an expense/income with a billing date,
   amount, suggested ledger, payment status, and optional receipt images.
2. Receipts are compressed on mobile, uploaded directly to the private `attachments`
   Supabase Storage bucket at `<firm>/<org>/<transaction>/<uuid>.jpg`, and registered
   through the API. Reviewers open them with short-lived signed URLs.
3. An accountant (`firm_accountant` or `firm_owner`) reviews the queue, assigns the final
   ledger, and approves. Approval calls the posting engine inside the same transaction.
4. Reject and request-info never touch the journal. Unpaid approvals can be settled with
   partial or full payments, each of which posts a payment/receipt entry.
5. The default system accounts `1100`, `2010`, `2150`, `9998`, and `9999` and the
   `1010`/`1020` payment accounts are prepared when the chart is seeded.

Email notifications and the BullMQ thumbnail worker are the remaining Phase 3 follow-ups.

## Banking and reconciliation

Phase 7 adds a CSV bank-statement workflow for firm accountants and firm owners:

1. **Bank accounts** are existing `payment_accounts` rows with `kind = 'bank'`, linked to
   ledger accounts. The Banking tab can add a bank account by creating an asset ledger
   account and its payment account atomically.
2. **Import** reads a CSV in the browser, sends the text to the API, and previews mapped
   rows, totals, balance continuity, and duplicate hints. The mapping supports signed
   amounts or debit/credit columns, ISO/DMY/MDY dates, decimal separators, and
   comma/semicolon delimiters. The API stores the filename, source hash, mapping, row
   counts, and importer; re-importing the same file is rejected until it is discarded.
3. **Matching** is at journal-line level. Exact amount/direction entries within ±3 days
   auto-match when the candidate is unique. Manual matching supports splits across
   multiple statement or journal lines; over-allocation is rejected on both sides.
4. **Create from line** posts a balanced voucher through `post_voucher` using selected
   counter accounts, then matches the created bank line. Closed periods reject the post.
5. **Reconcile** requires every line to be matched or ignored. The report shows statement
   opening/closing, cleared balance, live and snapshot book balances, difference,
   unmatched book items, and the importer/reconciler audit fields. A non-zero difference
   requires acknowledgement and a note.
6. Reconciled statements are immutable; an unreconciled statement can be discarded to fix
   a bad mapping. Reversing a bank-matched entry is blocked.

Clients (`org_user`) do not see bank data; reads use `can_read_journal` and mutations use
`can_post_journal`. Excel/XLSX import, user-defined rules, and bank feeds are deferred.

## Public API v1

Phase 6 adds an organization-scoped API for external applications under `/api/v1`.
Internal accountant/client routes remain under `/api` and are unchanged.

1. Sign in as a firm owner or org admin, open **Developers**, and create an API key.
   The raw key is shown once; only its SHA-256 hash is stored.
2. Call with `X-API-Key: fmk_...`. Keys carry explicit scopes:
   `invoices:read`, `invoices:write`, and `reports:read`. A key is bound to one
   organization and cannot read another, even when its creator is a firm owner.
3. `POST /api/v1/invoices` creates and issues an invoice. It requires an
   `Idempotency-Key` header. Repeating the request with the same key and body returns the
   original invoice; reusing the key with a different body returns `409`.
4. `GET /api/v1/invoices` returns `{ data, nextCursor, hasMore }` with cursor pagination.
   `GET /api/v1/invoices/:id` returns the invoice and its lines. The profit-and-loss
   report is available at `GET /api/v1/reports/profit-and-loss`.
5. Errors use `{ error: { code, message, requestId, details? } }`; responses include
   `X-Request-Id`. Rate limits are per key (`429` with `Retry-After`).

The Developers screen also manages webhook endpoints and shows the recent delivery log.
Invoice issuance writes an `invoice.created` outbox row in the same database transaction.
A BullMQ worker (enabled with `WEBHOOK_WORKER_ENABLED=true`) delivers it with exponential
retries. Requests include `X-Webhook-Id` (the event id), `X-Webhook-Delivery`,
`X-Webhook-Timestamp`, and `X-Webhook-Signature: sha256=<hex>`, where the signature is
HMAC-SHA256 over `<timestamp>.<raw body>` using the endpoint's one-time `whsec_...`
secret. Deliveries are at-least-once; receivers should deduplicate on `X-Webhook-Id`.

The generated contract is committed at `apps/api/openapi/public-v1.json` and Swagger UI is
served at `/api/v1/docs`. Regenerate intentionally with:

```bash
pnpm --filter @firmmanger/api openapi:generate
```

CI runs `openapi:check`, so an uncommitted spec change fails the build. OAuth2, the full
resource catalogue, generated clients, Postman export, and a separate worker deployment
are deferred.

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

`pnpm test:rls` runs the Phase 1 pgTAP suite inside the local Supabase database container; its fixtures use fixed IDs and roll back, so existing local data does not affect the result. `pnpm test:posting` runs the Phase 2 Vitest integration, concurrency, RLS, and fast-check property tests against `SUPABASE_DATABASE_URL`.

If the Supabase containers report healthy but host connections to `127.0.0.1:54331`/`54332`/`54339` time out, a stale `wslrelay.exe` is usually holding the loopback ports. Stop it and Docker's `com.docker.backend` listener takes over (the relay restarts on demand):

```powershell
Get-Process wslrelay
Stop-Process -Name wslrelay -Force
```

Restarting only the containers does not clear this state.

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
