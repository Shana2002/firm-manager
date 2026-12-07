# Development Plan: Multi-Organization Accounting Platform

Phase-by-phase build plan, written to be executed with **Claude Code**.

**Stack:** React + TypeScript (Vite) · React Native (Expo) · NestJS · PostgreSQL + Auth + Storage (self-hosted Supabase) · Redis + BullMQ
**Repo style:** pnpm monorepo

---

## 0. How to use this plan with Claude Code

### 0.1 Working loop (repeat for every task)

1. **Plan first.** Start each task in plan mode (`Shift+Tab` twice, or `/plan`). Ask Claude to read the relevant files and propose steps. Approve before it edits.
2. **One small task per session.** A task = one table group, one module, or one screen. Run `/clear` between tasks so context stays clean.
3. **Tests before or with code.** Ask for failing tests first for anything touching money, posting, or permissions.
4. **Run the checks.** Every task ends with `pnpm lint && pnpm typecheck && pnpm test`. Tell Claude to fix failures before stopping.
5. **Commit per task** on a feature branch (`feat/phase-2-posting-engine`). Ask Claude to write the commit message. Review the diff yourself before merging.
6. **Update `CLAUDE.md`** whenever you make a decision Claude must remember (naming, patterns, "never do X").

### 0.2 Model tiering (cost control)

| Work type                                                                         | Model                |
| --------------------------------------------------------------------------------- | -------------------- |
| Posting engine, RLS policies, migrations, security review, architecture decisions | Sonnet (or stronger) |
| CRUD modules, DTOs, React screens, form wiring, test boilerplate, docs            | Haiku                |

Rule of thumb: if a bug in it could silently corrupt financial data, use the stronger model and review line by line.

### 0.3 Suggested Claude Code setup

- `CLAUDE.md` at repo root (template in section 1.3).
- Optional subagents in `.claude/agents/`:
  - `db-reviewer`: reviews migrations and RLS for tenant leaks and missing indexes.
  - `accounting-auditor`: checks that no code writes `journal_*` outside the posting engine and that money never uses floats.
  - `test-writer`: writes unit and property tests for a given module.
- Optional hooks in `.claude/settings.json`: run `pnpm lint` and `pnpm typecheck` after edits.
- MCP: a Postgres MCP or `psql` access to a **local dev** database only. Never point Claude Code at the production database.

### 0.4 Ground rules (put these in CLAUDE.md)

- Money: Postgres `numeric(14,2)` and `decimal.js`. Never JS `number` for amounts.
- Only the posting engine writes `journal_entries` and `journal_lines`.
- Posted entries are immutable. Correct with reversal entries.
- Every tenant table has `organization_id` and an RLS policy. No table ships without one.
- Every migration is forward-only and reviewed. No editing applied migrations.
- Public API: version in path, idempotency on POST, no breaking changes within a version.
- Never commit secrets. Use `.env` files and a secrets manager on the VPS.

---

## Phase 0: Foundation and environment (about 1 week)

**Goal:** an empty but production-shaped skeleton with CI, local dev, and a deployable VPS.

### Tasks

1. **Monorepo scaffold**
   ```
   /apps/api        NestJS
   /apps/web        React + Vite + TypeScript
   /apps/mobile     Expo (React Native)
   /packages/shared types, zod schemas, constants, API client
   /packages/ui     shared design tokens (optional)
   /supabase        migrations, seed, config
   /docs            decisions (ADRs), API notes
   ```
2. **Local dev environment:** Docker Compose with Postgres, Redis, and Supabase local stack (`supabase start`). One command to boot everything.
3. **Tooling:** ESLint, Prettier, TypeScript strict mode, Husky + lint-staged, Vitest or Jest, Playwright (web e2e, added later).
4. **CI** (GitHub Actions): install, lint, typecheck, test, build on every PR.
5. **VPS baseline:** self-hosted Supabase with SSL (reverse proxy), firewall, non-root user, automatic security updates.
6. **Backups from day one:** daily `pg_dump`, WAL archiving, storage bucket sync, all copied **off the VPS**. Write and test a restore script now.
7. **Environments:** `dev` (local), `staging` (VPS, separate DB), `prod`.
8. **`CLAUDE.md`** with stack, commands, folder map, and the ground rules above.

### Claude Code prompts

> Read CLAUDE.md. Scaffold a pnpm monorepo with apps/api (NestJS), apps/web (Vite React TS), apps/mobile (Expo TS), packages/shared. Configure strict TypeScript, ESLint, Prettier, and root scripts `lint`, `typecheck`, `test`, `build`. Do not add features yet.

> Add a docker-compose.yml for local Postgres 15 and Redis, plus a README section for booting everything with one command.

> Write a GitHub Actions workflow that runs lint, typecheck, and test on pull requests using pnpm caching.

### Done when

- [ ] `pnpm dev` boots API, web, and local DB.
- [ ] CI is green on an empty PR.
- [ ] A backup was taken **and restored** onto a fresh database.

---

## Phase 1: Identity, tenancy, and organizations (about 2 weeks)

**Goal:** firms, organizations, users, roles, invitations, with tenant isolation proven by tests.

### Data

`firms`, `organizations` (name, registration no., tax ID, fiscal year start, currency, contacts, status, logo), `profiles`, `memberships (user, org, role)`, `invitations`, `audit_log`.

Roles: `firm_owner`, `firm_accountant`, `org_admin`, `org_user`.

### Tasks

1. Migrations for the tables above, with indexes on `(organization_id, ...)`.
2. **RLS policies** for every table, plus a helper SQL function `has_org_role(org_id, roles[])`.
3. **Custom JWT claims** (`firm_id`, role hints) via a Supabase auth hook. Membership remains the source of truth.
4. **NestJS auth module:** JWT guard, `@Roles()` decorator, `@CurrentOrg()` decorator that resolves and verifies the active organization.
5. **Organizations module:** create, update, archive, list, plus assigned staff.
6. **Invitations:** invite by email, token, accept flow, role assignment.
7. **Audit log:** a generic trigger writing who, what, before, after, and when.
8. **Web:** login, firm dashboard shell, **organization switcher**, organization list and profile pages.
9. **Mobile:** login, org selection (for users in more than one org), empty home screen.
10. **RLS test suite:** automated tests that log in as user A and attempt to read or write user B's org data across every table. These must fail closed.

### Claude Code prompts

> Plan only: design the SQL migration for firms, organizations, memberships, invitations, audit_log with RLS. List every policy and explain the threat each one blocks. Wait for my approval.

> Implement the approved migration. Then write a pgTAP or Vitest suite that proves a user in org A cannot select, insert, update, or delete anything in org B for every table.

> Use the db-reviewer subagent to review this migration for tenant leaks.

### Done when

- [x] Cross-tenant access tests pass for every table.
- [x] An accountant can create an org, invite an `org_admin`, and that user can log in on web and mobile.
- [x] Audit log records org and membership changes.

> Status: Phase 1 is complete. The database tenancy layer passes 189 pgTAP assertions; the web
> has email sign-in/sign-up, firm/org onboarding, an organization picker, and a Team tab for
> invitations; invited users accept a one-time link on the web. The Expo app supports session
> persistence, sign-in/sign-up, organization selection, and an empty organization home. Invite
> delivery is manual in development (copy the one-time link); an email worker is not built yet.

---

## Phase 2: Accounting core and posting engine (about 3 weeks)

**Goal:** a correct, immutable, double-entry journal. This is the most important phase. Go slowly.

### Data

`accounts` (chart of accounts tree), `account_templates`, `fiscal_years`, `periods`, `journal_entries`, `journal_lines`, `number_sequences`, `period_balances`.

### Tasks

1. **Chart of accounts:** types (asset, liability, equity, income, expense), subtypes, parent/group, `is_postable`, `is_system`. Seed templates (retail, salon, tours, services, general).
2. **Journal tables** with database-level guarantees:
   - Deferred constraint trigger: `sum(debit) = sum(credit)` per entry.
   - Check constraint: a line is debit **or** credit, never both, never negative.
   - Trigger blocking `UPDATE` and `DELETE` on posted entries and their lines.
   - Trigger blocking posting into closed periods.
3. **Gapless voucher numbers:** `number_sequences` with row locking, per org, voucher type, and fiscal year.
4. **Posting engine (NestJS service):** one entry point, `post(voucherDraft)`, that validates, locks the sequence, inserts entry and lines in one transaction, updates `period_balances`, and writes the audit record.
5. **Reversal:** `reverse(entryId)` creates a mirrored entry linked to the original.
6. **Voucher types:** payment, receipt, journal, contra. (Invoices and bills come in Phase 4.)
7. **Fiscal years, opening balances, period close and reopen** (permission restricted, audited).
8. **Core reports** (SQL functions or views): trial balance, general ledger, day book. Built from the journal only.
9. **Web (accountant mode):** chart of accounts screen, voucher entry grid with ledger autocomplete and keyboard shortcuts, journal list, reversal button, trial balance and ledger views.
10. **Tests (heavy):**
    - Unit tests for every voucher type.
    - **Property-based test** (fast-check): random sequences of post and reverse operations always leave the trial balance at zero.
    - Concurrency test: parallel posting never produces duplicate or gapped voucher numbers.

### Claude Code prompts

> Plan only: design the journal schema and the posting engine API. Include the constraints and triggers that enforce balance, immutability, and closed periods at the database level. List edge cases (rounding, concurrent posting, reversal of a reversal). Wait for approval.

> Implement the posting engine with tests first. Write failing tests for: unbalanced entry rejected, closed period rejected, posted entry cannot be updated, voucher numbers are gapless under 50 concurrent posts.

> Add a fast-check property test: for any random sequence of valid vouchers and reversals, the trial balance sums to zero and period_balances matches a recomputation from journal_lines.

> Use the accounting-auditor subagent to confirm nothing outside the posting engine writes to journal tables and no float math touches money.

### Done when

- [x] Property and concurrency tests pass.
- [x] `period_balances` always equals a fresh recomputation from the journal.
- [x] An accountant can enter opening balances, post vouchers, and see a correct trial balance.

> Status: the Phase 2 backend/database work is complete — journal schema, RLS, deferred
> balance/period/immutability triggers, gapless numbering, posting/reversal/period RPCs,
> opening balances, account-template seeding, trial balance/general ledger/day book,
> `period_balances` reconciliation, the NestJS `PostingService`, 22 posting tests, and 189
> Phase 1 pgTAP assertions. The fast-check property and the 50-submitted-post concurrency
> test pass.
>
> The accountant web/auth layer is implemented: Supabase email sign-in/sign-up, onboarding,
> chart seeding, fiscal years, periods, opening balances, voucher entry, reversal, trial
> balance, day book, and general ledger. The API verifies ES256 Supabase tokens with the
> local JWKS. The full authenticated API flow behind those screens was verified end to end
> (sign-up → onboarding → seeding → fiscal year → opening balances → voucher → reports →
> reversal → period close/reopen). Remaining operational work: production pooler throughput
> for 50 simultaneous DB transactions; the local test pool stays capped at four connections.
> If local loopback ports stop forwarding, see the `wslrelay` note in the README.

---

## Phase 3: Collection flow (client submissions to books) (about 2 weeks)

**Goal:** your original requirement. Clients submit income and expenses; the accountant reviews and posts.

### Data

`transactions`, `attachments`, `payments`, `comments`, `parties` (vendors and customers), `payment_accounts`, plus a Storage bucket policy.

### Tasks

1. **Migrations and RLS:** clients can insert `draft` or `submitted` only for their own orgs, and read their own org's rows. Only accountants can set `ledger_id`, `approved`, or `rejected`.
2. **Default ledgers:** every org gets an "Other / Unclassified" suspense account. Client choice goes to `suggested_ledger_id`.
3. **Storage:** private bucket, path `firm/org/yyyy/mm/uuid.ext`, signed URLs, storage RLS mirroring table RLS, size and type limits.
4. **Mobile expense form (priority screen):** ledger picker (with "Other / not sure"), billing date, camera and gallery upload with on-device compression (about 1600 px, quality 70 to 80), multiple attachments, remark, payer selection, amount, mark as paid, submit. Mirror this for income.
5. **Web client portal:** the same forms plus a list with filters and status chips.
6. **Accountant inbox (web):** pending submissions across all orgs, filter by org, image viewer beside the form, approve (assign final ledger), request info (comment back), reject.
7. **Approval posts a journal entry** through the posting engine, using the mapping table:

   | Submission                       | Entry                           |
   | -------------------------------- | ------------------------------- |
   | Expense paid from company bank   | Dr Expense, Cr Bank             |
   | Expense unpaid                   | Dr Expense, Cr Accounts Payable |
   | Expense paid by owner personally | Dr Expense, Cr Due to Owner     |
   | Income received                  | Dr Bank/Cash, Cr Income         |
   | Income not yet received          | Dr Receivable, Cr Income        |

8. **Mark as paid or received:** a `payments` record (date, amount, method, account), with partial payments, which posts the settlement entry.
9. **Notifications (basic):** email when a submission needs info or is approved. Push notifications later.
10. **Thumbnail job** (BullMQ worker).

### Claude Code prompts

> Implement the mobile expense submission screen in apps/mobile using the shared zod schema. Fields: ledger (with Other), billing date, images (camera or gallery, compressed to 1600px), remark, payer, amount, paid toggle. Follow the design tokens in CLAUDE.md. Show loading, error, and offline-failure states.

> Implement the approve endpoint. It must call the posting engine, never write journal rows directly. Add tests for each row of the mapping table.

### Done when

- [x] A client submits an expense with a photo from the phone, the accountant approves it, and the trial balance reflects it.
- [x] A rejected or needs-info item never touches the journal.
- [x] Marking paid later posts the correct settlement entry.

> Status: the core collection flow is complete — schema, RLS, review/approval RPCs that
> call the posting engine atomically, client-safe ledger options, private receipt uploads,
> the web client portal and accountant Inbox, mobile submission with camera/gallery and
> compression, partial/full payments, and integration/storage tests. Email notifications
> and the BullMQ thumbnail worker remain as the two Phase 3 follow-ups.

---

## Phase 4: Sales, purchases, and parties (about 3 weeks)

**Goal:** invoices and bills with proper receivable and payable sub-ledgers.

### Tasks

1. **Customers and vendors:** CRUD, statements, opening balances.
2. **Sales invoices:** lines, tax, due dates, numbering, draft/sent/paid/void states, posting (Dr Receivable, Cr Income, Cr Tax).
3. **Purchase bills:** same model on the payables side.
4. **Credit notes and debit notes.**
5. **Payment allocation:** one payment to many invoices, partial payments, overpayments as credit.
6. **Tax codes and rates:** VAT/SVAT/WHT configurable per org, tax report.
7. **PDF invoices:** BullMQ worker, branded template per org, email send.
8. **Recurring invoices** and saved transaction templates.
9. **Aged receivables and payables reports.**
10. **Simple mode UI:** "Money in / Money out" screens for non-accountants that hide debits and credits.

### Done when

- [x] Invoice, partial payment, full payment, and credit note flows all keep the books balanced.
- [x] Ageing reports match the sub-ledger totals exactly.

> Status: the core billing flow is complete — parties, tax codes, sales invoices, purchase
> bills, credit/debit notes, gapless document numbering, payment allocation with
> overpayment credit, and current aged receivables/payables. Ageing reconciles to the
> AR/AP control accounts and reports any unreconciled control-account movements explicitly.
> Remaining Phase 4 follow-ups: PDF invoices/email and the BullMQ worker, recurring
> invoices/templates, the simple Money in/out UI, party statements/opening balances, and
> issued-document void/reversal.

---

## Phase 5: Financial reports and exports (about 2 weeks)

1. **Profit and loss**, **balance sheet**, **cash flow**, with date range and comparison periods.
2. **Party statements**, expense by category, ledger statements.
3. **Exports:** PDF (pdfmake or headless renderer in a worker) and Excel (`exceljs`), with firm branding.
4. **Report caching** in Redis, invalidated on posting.
5. **Reconciliation tests:** balance sheet balances, P&L net equals the change in retained earnings, totals match the trial balance.
6. **Accountant dashboards:** per-org dashboard (income and expense this month, unpaid bills, pending reviews) and the firm-level overview.

### Done when

- [x] Reports for a seeded sample company match a hand-calculated spreadsheet.
- [ ] Reports for a 100k-line org load in under a few seconds.

> Status: the core Phase 5 reports are implemented — P&L with comparisons, balance sheet
> with derived prior/current earnings, direct cash flow with reconciliation, party and
> ledger statements with opening balances, expense-by-account, and per-org/firm dashboard
> cards. PDF/Excel exports and Redis report caching are deferred. The 100k-line timing gate
> still needs a dedicated production-scale benchmark; the report queries use the existing
> journal indexes and date-bounded joins.

---

## Phase 6: Public API v1 and webhooks (about 3 weeks)

**Goal:** stable, documented endpoints for external applications.

### Tasks

1. **Separate API surface:** `/api/v1/*` served through NestJS (not directly through Supabase), on `api.yourdomain.com` behind the reverse proxy with request-size limits.
2. **Authentication:**
   - API keys scoped per organization or firm, hashed at rest, shown once, rotatable and revocable.
   - Scopes such as `transactions:read`, `transactions:write`, `invoices:write`, `reports:read`.
   - OAuth2 (authorization code and client credentials) for third-party apps.
3. **Cross-cutting:** rate limiting (`429` with `Retry-After`), **idempotency keys** on all POSTs, cursor pagination, consistent error format, request logging per key.
4. **Resources:** organizations, accounts, customers, vendors, transactions (plus approve, reject, payments, attachments), invoices, bills, payments, journal entries (plus reverse), bank accounts, reports.
5. **Webhooks:** outbox table written in the same DB transaction as the change, BullMQ delivery with exponential retry, HMAC signature and timestamp, delivery log UI, test-send button.
6. **Docs:** `@nestjs/swagger` OpenAPI spec, hosted with Scalar or Redoc, Postman collection, and a generated TypeScript client in `packages/shared`.
7. **Developer settings UI:** create and revoke keys, manage webhooks, view logs.
8. **Contract tests:** the OpenAPI spec is the source of truth. Fail CI on breaking changes.

### Claude Code prompts

> Plan only: design the API key auth guard, scope system, and idempotency middleware for /api/v1. Explain how an API key resolves to an organization and how cross-org access is prevented. Wait for approval.

> Implement the outbox pattern and webhook delivery worker with HMAC signing, retries with backoff, and a delivery log table. Include tests for retry and signature verification.

### Done when

- [x] An external script can create an invoice (twice with the same Idempotency-Key, creating only one), then receive an `invoice.created` webhook.
- [x] A key for org A can never read org B.
- [x] CI blocks an accidental breaking change to the spec.

> Status: the core Phase 6 surface is implemented — organization-bound hashed API
> keys with scopes, create+issue idempotent invoices under `/api/v1`, cursor-paginated
> invoice reads, a P&L endpoint, transactional `invoice.created` outbox rows, BullMQ
> delivery with HMAC-SHA256/retries/delivery logs, the developer settings screen, and a
> committed OpenAPI contract checked in CI. OAuth2, the full resource catalogue, a
> generated TypeScript client, Postman export, and a separate worker deployment are
> deferred follow-ups.

---

## Phase 7: Banking and reconciliation (about 3 weeks)

1. Bank accounts as ledger accounts, statement **CSV and Excel import** with column mapping per bank.
2. Bank transactions staging table, duplicate detection.
3. **Auto-match rules:** amount and date proximity to existing payments, and user-defined rules (text contains X, then account Y).
4. **Reconciliation screen:** match, create-from-bank-line, split, and mark reconciled, with a reconciliation report.
5. Statement balance versus book balance check.

### Done when

- [x] A month's bank statement can be imported and fully reconciled, with an auditable report.

> Status: the core Phase 7 banking workflow is implemented — bank-account setup, CSV
> import with column mapping/duplicate detection, exact auto-match, manual match/split/
> unmatch/ignore, create-from-bank-line posting, statement-vs-book reconciliation, and
> the accountant-only Banking tab. Excel/XLSX import, user-defined matching rules, bank
> feeds, and mobile reconciliation are deferred follow-ups.

---

## Phase 8: Migration, hardening, and launch (about 3 weeks)

1. **Importers:** Tally (XML and Excel) and QuickBooks (CSV) for chart of accounts, parties, opening balances, and optionally transactions. Always import as a draft batch with a preview and an undo.
2. **Security review:** RLS audit, dependency audit, secrets scan, file-upload abuse tests, rate-limit tests, optional MFA for accountant accounts.
3. **Performance:** indexes from real query plans, load test with 1M journal lines, report caching tuning.
4. **Observability:** structured logs, error tracking (Sentry), uptime checks, DB and disk alerts, BullMQ dashboard.
5. **Backup drill:** restore production backup onto a fresh server and run the reconciliation tests against it.
6. **Mobile release:** EAS builds, TestFlight and Play internal track, privacy policy and store listings.
7. **Docs:** user guides (simple mode and accountant mode), API docs, an operations runbook.
8. **Pilot:** onboard two or three of your customer's real clients, run a full month-end, and collect feedback before wider rollout.

### Done when

- [ ] A real client completes a month-end with no manual database fixes.
- [ ] Restore drill succeeded within the target recovery time.

---

## Phase 9: After launch (backlog)

- Offline queue and sync for the mobile app
- OCR to pre-fill amount, date, and vendor from a bill photo
- Push notifications
- Multi-currency with revaluation
- Inventory (stock movements, weighted average cost, COGS)
- Cost centers and budgets
- Fixed assets and depreciation
- Subscription billing for your customer's own clients
- Optional payroll (usually a separate product)

---

## Timeline summary

| Phase | Focus                           | Estimate (one developer + Claude Code) |
| ----- | ------------------------------- | -------------------------------------- |
| 0     | Foundation                      | 1 week                                 |
| 1     | Identity and tenancy            | 2 weeks                                |
| 2     | Accounting core                 | 3 weeks                                |
| 3     | Collection flow (MVP milestone) | 2 weeks                                |
| 4     | Sales and purchases             | 3 weeks                                |
| 5     | Reports and exports             | 2 weeks                                |
| 6     | Public API and webhooks         | 3 weeks                                |
| 7     | Banking                         | 3 weeks                                |
| 8     | Migration and launch            | 3 weeks                                |

Estimates are rough and assume focused, full-time work. Treat the end of **Phase 3** as the first demo to your customer: clients can submit, he can review and post, and a trial balance exists. Show it to him early and let his feedback reshape Phases 4 to 7.

---

## Appendix A: `CLAUDE.md` template

```markdown
# Project: Multi-Org Accounting Platform

## Stack

React+TS (Vite), Expo, NestJS, PostgreSQL (self-hosted Supabase), Redis+BullMQ. pnpm monorepo.

## Commands

- pnpm dev start everything locally
- pnpm lint | typecheck | test | build
- pnpm db:migrate | db:reset | db:seed

## Structure

apps/api, apps/web, apps/mobile, packages/shared, supabase/migrations, docs/

## Hard rules

1. Money = numeric(14,2) in DB, decimal.js in code. Never JS floats.
2. Only PostingEngine writes journal_entries/journal_lines.
3. Posted entries are immutable; fix by reversal.
4. Every tenant table: organization_id + RLS policy + RLS test.
5. Migrations are forward-only; never edit an applied one.
6. Public API changes must be additive within /v1.
7. Never touch production data or secrets. Dev database only.

## Conventions

- TypeScript strict, zod schemas shared from packages/shared.
- NestJS: one module per domain, DTO validation on every endpoint.
- Tests live beside source as *.spec.ts; money logic requires tests before merge.
- UI: follow the project's design tokens and color palette.

## Workflow

Plan first for any task touching db, auth, or posting. Run lint, typecheck, test before finishing.
```

## Appendix B: Definition of done (every task)

- [ ] Tests written and passing, including negative and permission cases
- [ ] `pnpm lint && pnpm typecheck && pnpm test` green
- [ ] No new table without RLS and an RLS test
- [ ] No direct journal writes outside the posting engine
- [ ] Migration reviewed by `db-reviewer`
- [ ] API changes reflected in OpenAPI spec
- [ ] `CLAUDE.md` or `/docs` updated if a decision was made
- [ ] Reviewed diff before merging
