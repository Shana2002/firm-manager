# Supabase local database

This directory contains the Phase 1 identity/tenancy migration, the Phase 2
journal/posting migration, and their test suites.

## Ports

The local Supabase config uses non-default ports because another local Supabase
project already owns the defaults on this machine:

| Service   | URL/port                                                  |
| --------- | --------------------------------------------------------- |
| API       | `http://127.0.0.1:54331`                                  |
| Postgres  | `postgresql://postgres:postgres@127.0.0.1:54332/postgres` |
| Studio    | `http://127.0.0.1:54333`                                  |
| Mailpit   | `http://127.0.0.1:54334`                                  |
| Analytics | `54337`                                                   |
| Shadow DB | `54330`                                                   |

Change them in `config.jsonc` if those ports are also taken. If you change the
project id, update the container name in `tests/run.sh` or set
`SUPABASE_DB_CONTAINER`.

## Run

```powershell
# Docker Desktop must be running.
pnpm dlx supabase@latest start
```

`start` applies the Phase 1 and Phase 2 migrations and the empty `seed.sql`.

Reset and reapply after editing a migration:

```powershell
pnpm dlx supabase@latest db reset
```

## Test

The Phase 1 pgTAP suite expects a freshly seeded database. Reset first, then run it:

```bash
pnpm dlx supabase@latest db reset
bash supabase/tests/run.sh
```

The runner executes the pgTAP suite inside `supabase_db_firmmanger` and exits
non-zero if any assertion fails. This is the working path on Windows with a
custom database port; the CLI's `supabase test db` helper container can fail to
reach `127.0.0.1:54332` even though the database is healthy.

The Phase 2 journal/posting suite uses Vitest and the same local database:

```bash
pnpm test:posting
```

It covers posting, reversal, opened/closed periods, immutability, RLS, opening
balances, account-template seeding, trial balance/general ledger/day book, 50
concurrent posts, and the fast-check trial-balance/period-balance property. The
test pool is capped at four connections because the Windows Docker port proxy
resets under higher simultaneous connection counts; the 50 post calls are still
issued concurrently and exercise the sequence row lock.

The local Supabase pooler is enabled on port `54339` with tenant `pooler-dev`.
Use `SUPABASE_POOLER_URL` in `.env.example` for a production-shaped pooler URL;
the local Windows proxy can be flaky for many simultaneous pooler connections.

Expected result and full output end with:

```text
1..189
pgTAP suite passed.
```

If you run the project on the default ports and the CLI test helper works:

```powershell
pnpm dlx supabase@latest test db
```

## Stop

```powershell
pnpm dlx supabase@latest stop
```

## What the migrations enforce

Phase 1:

- `memberships` is the sole authorization source; JWT role/firm claims are not trusted.
- A `firm_owner` membership in any org grants access to every org in that firm.
- A `firm_accountant` is scoped to assigned orgs; `org_admin`/`org_user` are org-scoped.
- Direct INSERT and DELETE are denied on all five tenancy tables; direct UPDATE is limited
  to safe firm/org profile columns.
- Membership, invitation, and audit writes go through security-definer RPCs or
  the audit trigger.
- `invitations.token_hash` is not selectable by `authenticated`.
- `audit_log` is append-only and has no client write path.

Phase 2:

- Journal entries are balanced by a deferred database constraint trigger; lines are debit XOR credit.
- Posted entries/lines are immutable; corrections are reversal entries, one per entry.
- Closed periods reject posting/reversal; close/reopen are audited, with reopen limited to firm owners.
- Voucher numbers are allocated under a `number_sequences` row lock and are unique per org/type/fiscal year.
- `period_balances` is maintained only by the posting engine and matches journal-line recomputation.
- Only the security-definer posting RPCs write journal tables; direct journal writes are denied.
- Money is `numeric(14,2)` in Postgres and decimal strings/`decimal.js` in TypeScript.
