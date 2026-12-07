import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { api } from '../lib/api';
import type {
  Account,
  CreatedFirmAndOrg,
  DayBookRow,
  FiscalYear,
  GeneralLedgerRow,
  JournalLineDraft,
  Organization,
  Period,
  PostedVoucher,
  TrialBalanceRow,
  VoucherType,
} from '../lib/types';
import { BankingPanel } from './BankingPanel';
import { BillingPanel } from './BillingPanel';
import { ClientPortal } from './ClientPortal';
import { DevelopersPanel } from './DevelopersPanel';
import { FinancialReportsPanel } from './FinancialReportsPanel';
import { InboxPanel } from './InboxPanel';
import { JournalLinesEditor } from './JournalLinesEditor';
import { TeamPanel } from './TeamPanel';

interface AccountantDashboardProps {
  session: Session;
  onSignOut: () => void;
}

type Tab = 'books' | 'reports' | 'banking' | 'billing' | 'inbox' | 'team' | 'developers' | 'setup';

const tabLabels: Record<Tab, string> = {
  books: 'Books',
  reports: 'Reports',
  banking: 'Banking',
  billing: 'Billing',
  inbox: 'Inbox',
  team: 'Team',
  developers: 'Developers',
  setup: 'Setup',
};

const templateGroups = ['general', 'retail', 'salon', 'tours', 'services'] as const;
const voucherTypes: VoucherType[] = ['payment', 'receipt', 'journal', 'contra'];

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultLines(accounts: Account[]): JournalLineDraft[] {
  const accountId = accounts.find((account) => account.isPostable)?.id ?? '';

  return [
    { accountId, debit: '0', credit: '0' },
    { accountId, debit: '0', credit: '0' },
  ];
}

function rangeQuery(from: string, to: string): string {
  const params = new URLSearchParams();

  if (from) {
    params.set('from', from);
  }
  if (to) {
    params.set('to', to);
  }

  const query = params.toString();
  return query ? `?${query}` : '';
}

export function AccountantDashboard({ session, onSignOut }: AccountantDashboardProps) {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [fiscalYears, setFiscalYears] = useState<FiscalYear[]>([]);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [trialBalance, setTrialBalance] = useState<TrialBalanceRow[]>([]);
  const [dayBook, setDayBook] = useState<DayBookRow[]>([]);
  const [ledgerRows, setLedgerRows] = useState<GeneralLedgerRow[]>([]);
  const [ledgerAccountId, setLedgerAccountId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('books');

  const [firmName, setFirmName] = useState('My Accounting Firm');
  const [organizationName, setOrganizationName] = useState('First Client');
  const [seedTemplate, setSeedTemplate] = useState<(typeof templateGroups)[number]>('general');
  const [fiscalYearName, setFiscalYearName] = useState('FY2026');
  const [fiscalYearStart, setFiscalYearStart] = useState('2026-01-01');

  const [openingFyId, setOpeningFyId] = useState('');
  const [openingDescription, setOpeningDescription] = useState('Opening balances');
  const [openingLines, setOpeningLines] = useState<JournalLineDraft[]>([]);

  const [voucherType, setVoucherType] = useState<VoucherType>('journal');
  const [voucherDate, setVoucherDate] = useState(today());
  const [voucherDescription, setVoucherDescription] = useState('');
  const [voucherLines, setVoucherLines] = useState<JournalLineDraft[]>([]);
  const [reportFrom, setReportFrom] = useState('');
  const [reportTo, setReportTo] = useState('');

  const selectedOrg = organizations.find((organization) => organization.id === selectedOrgId);
  const isMemberOnly = selectedOrg?.role === 'org_user';
  const canManageTeam = selectedOrg?.role === 'firm_owner' || selectedOrg?.role === 'org_admin';
  const canReview = selectedOrg?.role === 'firm_owner' || selectedOrg?.role === 'firm_accountant';

  const loadOrganizations = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const list = await api.get<Organization[]>('/organizations');
      setOrganizations(list);
      setSelectedOrgId((current) =>
        list.some((organization) => organization.id === current) ? current : (list[0]?.id ?? ''),
      );
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load organizations');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadOrgData = useCallback(async () => {
    if (!selectedOrgId || isMemberOnly) {
      setAccounts([]);
      setFiscalYears([]);
      setPeriods([]);
      setTrialBalance([]);
      setDayBook([]);
      setLedgerRows([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const range = rangeQuery(reportFrom, reportTo);
      const [accountList, yearList, periodList, trial, book] = await Promise.all([
        api.get<Account[]>(`/organizations/${selectedOrgId}/accounts`),
        api.get<FiscalYear[]>(`/organizations/${selectedOrgId}/fiscal-years`),
        api.get<Period[]>(`/organizations/${selectedOrgId}/periods`),
        api.get<TrialBalanceRow[]>(`/organizations/${selectedOrgId}/trial-balance${range}`),
        api.get<DayBookRow[]>(`/organizations/${selectedOrgId}/day-book${range}`),
      ]);

      setAccounts(accountList);
      setFiscalYears(yearList);
      setPeriods(periodList);
      setTrialBalance(trial);
      setDayBook(book);
      setOpeningFyId((current) =>
        yearList.some((year) => year.id === current) ? current : (yearList[0]?.id ?? ''),
      );
      setLedgerAccountId((current) =>
        accountList.some((account) => account.id === current)
          ? current
          : (accountList[0]?.id ?? ''),
      );
      setOpeningLines((current) => (current.length >= 2 ? current : defaultLines(accountList)));
      setVoucherLines((current) => (current.length >= 2 ? current : defaultLines(accountList)));

      if (accountList.length === 0 || yearList.length === 0) {
        setTab('setup');
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load the organization');
    } finally {
      setLoading(false);
    }
  }, [isMemberOnly, reportFrom, reportTo, selectedOrgId]);

  useEffect(() => {
    // Data fetching is an external-system synchronization; the callbacks own
    // their loading/error state transitions.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadOrganizations();
  }, [loadOrganizations]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadOrgData();
  }, [loadOrgData]);

  useEffect(() => {
    if (!selectedOrgId || !ledgerAccountId || isMemberOnly) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLedgerRows([]);
      return;
    }

    let cancelled = false;
    const range = rangeQuery(reportFrom, reportTo);
    const suffix = range ? `&${range.slice(1)}` : '';

    api
      .get<GeneralLedgerRow[]>(
        `/organizations/${selectedOrgId}/general-ledger?accountId=${encodeURIComponent(ledgerAccountId)}${suffix}`,
      )
      .then((rows) => {
        if (!cancelled) {
          setLedgerRows(rows);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : 'Could not load the ledger');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isMemberOnly, ledgerAccountId, reportFrom, reportTo, selectedOrgId]);

  useEffect(() => {
    if (
      ((tab === 'team' || tab === 'developers') && !canManageTeam) ||
      ((tab === 'inbox' || tab === 'billing' || tab === 'banking') && !canReview)
    ) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTab('books');
    }
  }, [canManageTeam, canReview, tab]);

  async function runAction(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError(null);
    setNotice(null);

    try {
      await action();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'The action failed');
    } finally {
      setBusy(null);
    }
  }

  async function handleOnboarding(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    await runAction('onboarding', async () => {
      await api.post<CreatedFirmAndOrg>('/organizations', {
        firmName,
        organizationName,
        currency: 'USD',
        fiscalYearStart: 1,
      });
      setNotice('Firm and organization created. You are the firm owner.');
      await loadOrganizations();
    });
  }

  async function handleSeedAccounts() {
    if (!selectedOrgId) {
      return;
    }

    await runAction('seed', async () => {
      await api.post(`/organizations/${selectedOrgId}/seed-accounts`, {
        templateGroup: seedTemplate,
      });
      setNotice('Chart of accounts created.');
      await loadOrgData();
    });
  }

  async function handleCreateFiscalYear(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedOrgId) {
      return;
    }

    await runAction('fiscal-year', async () => {
      await api.post(`/organizations/${selectedOrgId}/fiscal-years`, {
        name: fiscalYearName,
        startDate: fiscalYearStart,
      });
      setNotice('Fiscal year and periods created.');
      await loadOrgData();
    });
  }

  async function handleOpeningBalances(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedOrgId || !openingFyId) {
      setError('Create and select a fiscal year first.');
      return;
    }

    await runAction('opening', async () => {
      const description = openingDescription.trim();
      await api.post('/postings/opening-balances', {
        organizationId: selectedOrgId,
        fiscalYearId: openingFyId,
        ...(description ? { description } : {}),
        lines: openingLines,
      });
      setNotice('Opening balances posted.');
      await loadOrgData();
    });
  }

  async function handleVoucher(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedOrgId) {
      return;
    }

    await runAction('voucher', async () => {
      const posted = await api.post<PostedVoucher>('/postings/vouchers', {
        organizationId: selectedOrgId,
        voucherType,
        entryDate: voucherDate,
        description: voucherDescription.trim() || `${voucherType} voucher`,
        lines: voucherLines,
      });
      setNotice(`Posted voucher ${posted.voucherNumber}.`);
      await loadOrgData();
    });
  }

  async function handleReverse(entryId: string, entryDate: string) {
    await runAction(`reverse-${entryId}`, async () => {
      const reversalDate = today() < entryDate ? entryDate : today();
      await api.post(`/postings/entries/${entryId}/reverse`, { reversalDate });
      setNotice('Reversal posted.');
      await loadOrgData();
    });
  }

  async function handlePeriod(periodId: string, action: 'close' | 'reopen') {
    await runAction(`${action}-${periodId}`, async () => {
      await api.post(`/postings/periods/${periodId}/${action}`);
      setNotice(action === 'close' ? 'Period closed.' : 'Period reopened.');
      await loadOrgData();
    });
  }

  if (loading && organizations.length === 0) {
    return (
      <main className="app-shell">
        <div className="loading-card">Loading your workspace…</div>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Accountant workspace</p>
          <h1>{selectedOrg?.name ?? 'Firm Manager'}</h1>
          {selectedOrg ? (
            <p className="topbar-subtitle">
              {selectedOrg.firmName} · {selectedOrg.currency}
            </p>
          ) : null}
        </div>
        <div className="topbar-actions">
          {organizations.length > 0 ? (
            <label className="inline-field">
              <span>Organization</span>
              <select
                value={selectedOrgId}
                onChange={(event) => setSelectedOrgId(event.target.value)}
              >
                {organizations.map((organization) => (
                  <option key={organization.id} value={organization.id}>
                    {organization.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <span className="user-email">{session.user.email}</span>
          <button type="button" className="button-ghost" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </header>

      <div className="content">
        {error ? <div className="notice notice-error">{error}</div> : null}
        {notice ? <div className="notice notice-ok">{notice}</div> : null}

        {organizations.length === 0 ? (
          <section className="card onboarding-card">
            <div>
              <p className="eyebrow">Start here</p>
              <h2>Create your firm and first client organization</h2>
              <p className="muted">
                You will become the firm owner and can seed a chart of accounts, create a fiscal
                year, and post opening balances.
              </p>
            </div>
            <form className="form-grid" onSubmit={handleOnboarding}>
              <label className="field">
                <span>Firm name</span>
                <input
                  value={firmName}
                  onChange={(event) => setFirmName(event.target.value)}
                  required
                  disabled={busy !== null}
                />
              </label>
              <label className="field">
                <span>Organization name</span>
                <input
                  value={organizationName}
                  onChange={(event) => setOrganizationName(event.target.value)}
                  required
                  disabled={busy !== null}
                />
              </label>
              <button type="submit" className="button-primary" disabled={busy !== null}>
                {busy === 'onboarding' ? 'Creating…' : 'Create firm and organization'}
              </button>
            </form>
          </section>
        ) : null}

        {selectedOrg ? (
          <>
            {isMemberOnly ? (
              <ClientPortal organization={selectedOrg} />
            ) : (
              <>
                <div className="tabs" role="tablist" aria-label="Accountant sections">
                  {(
                    [
                      'books',
                      'reports',
                      ...(canReview ? ['banking'] : []),
                      ...(canReview ? ['billing'] : []),
                      ...(canReview ? ['inbox'] : []),
                      ...(canManageTeam ? ['team'] : []),
                      ...(canManageTeam ? ['developers'] : []),
                      'setup',
                    ] as Tab[]
                  ).map((item) => (
                    <button
                      key={item}
                      type="button"
                      role="tab"
                      aria-selected={tab === item}
                      className={tab === item ? 'tab tab-active' : 'tab'}
                      onClick={() => setTab(item)}
                    >
                      {tabLabels[item]}
                    </button>
                  ))}
                </div>

                {tab === 'books' ? (
                  <div className="book-grid">
                    <section className="card">
                      <div className="card-heading">
                        <div>
                          <p className="eyebrow">Daily entry</p>
                          <h2>Post a voucher</h2>
                        </div>
                        <span className="badge">{accounts.length} accounts</span>
                      </div>
                      {accounts.length < 2 ? (
                        <div className="empty-state">
                          Seed the chart of accounts in <strong>Setup</strong> before posting.
                        </div>
                      ) : (
                        <form className="stack" onSubmit={handleVoucher}>
                          <div className="form-grid three">
                            <label className="field">
                              <span>Voucher type</span>
                              <select
                                value={voucherType}
                                onChange={(event) =>
                                  setVoucherType(event.target.value as VoucherType)
                                }
                                disabled={busy !== null}
                              >
                                {voucherTypes.map((type) => (
                                  <option key={type} value={type}>
                                    {type}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="field">
                              <span>Entry date</span>
                              <input
                                type="date"
                                value={voucherDate}
                                onChange={(event) => setVoucherDate(event.target.value)}
                                required
                                disabled={busy !== null}
                              />
                            </label>
                            <label className="field">
                              <span>Description</span>
                              <input
                                value={voucherDescription}
                                onChange={(event) => setVoucherDescription(event.target.value)}
                                placeholder="What is this entry for?"
                                disabled={busy !== null}
                              />
                            </label>
                          </div>
                          <JournalLinesEditor
                            accounts={accounts}
                            lines={voucherLines}
                            onChange={setVoucherLines}
                            disabled={busy !== null}
                          />
                          <button type="submit" className="button-primary" disabled={busy !== null}>
                            {busy === 'voucher' ? 'Posting…' : 'Post voucher'}
                          </button>
                        </form>
                      )}
                    </section>

                    <section className="card">
                      <div className="card-heading">
                        <div>
                          <p className="eyebrow">Start of year</p>
                          <h2>Opening balances</h2>
                        </div>
                      </div>
                      {fiscalYears.length === 0 ? (
                        <div className="empty-state">
                          Create a fiscal year in <strong>Setup</strong> first.
                        </div>
                      ) : (
                        <form className="stack" onSubmit={handleOpeningBalances}>
                          <div className="form-grid two">
                            <label className="field">
                              <span>Fiscal year</span>
                              <select
                                value={openingFyId}
                                onChange={(event) => setOpeningFyId(event.target.value)}
                                disabled={busy !== null}
                              >
                                {fiscalYears.map((year) => (
                                  <option key={year.id} value={year.id}>
                                    {year.name} · {year.startDate}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="field">
                              <span>Description</span>
                              <input
                                value={openingDescription}
                                onChange={(event) => setOpeningDescription(event.target.value)}
                                disabled={busy !== null}
                              />
                            </label>
                          </div>
                          <JournalLinesEditor
                            accounts={accounts}
                            lines={openingLines}
                            onChange={setOpeningLines}
                            disabled={busy !== null || accounts.length < 2}
                          />
                          <p className="hint">
                            Opening balances can only be posted once per fiscal year, before any
                            other entries.
                          </p>
                          <button
                            type="submit"
                            className="button-primary"
                            disabled={busy !== null || accounts.length < 2}
                          >
                            {busy === 'opening' ? 'Posting…' : 'Post opening balances'}
                          </button>
                        </form>
                      )}
                    </section>
                  </div>
                ) : null}

                {tab === 'reports' ? (
                  <div className="stack">
                    <FinancialReportsPanel
                      organization={selectedOrg}
                      canViewFirm={selectedOrg.role === 'firm_owner'}
                    />
                    <section className="card">
                      <div className="card-heading">
                        <div>
                          <p className="eyebrow">Books</p>
                          <h2>Trial balance</h2>
                        </div>
                        <div className="range-fields">
                          <label className="inline-field">
                            <span>From</span>
                            <input
                              type="date"
                              value={reportFrom}
                              onChange={(event) => setReportFrom(event.target.value)}
                            />
                          </label>
                          <label className="inline-field">
                            <span>To</span>
                            <input
                              type="date"
                              value={reportTo}
                              onChange={(event) => setReportTo(event.target.value)}
                            />
                          </label>
                        </div>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>Code</th>
                              <th>Account</th>
                              <th className="amount">Debit</th>
                              <th className="amount">Credit</th>
                              <th className="amount">Balance</th>
                            </tr>
                          </thead>
                          <tbody>
                            {trialBalance.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="empty-cell">
                                  No entries in this range.
                                </td>
                              </tr>
                            ) : (
                              trialBalance.map((row) => (
                                <tr key={row.accountId}>
                                  <td className="mono">{row.accountCode}</td>
                                  <td>{row.accountName}</td>
                                  <td className="amount mono">{row.debitTotal}</td>
                                  <td className="amount mono">{row.creditTotal}</td>
                                  <td className="amount mono">{row.balance}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </section>

                    <section className="card">
                      <div className="card-heading">
                        <div>
                          <p className="eyebrow">Journal</p>
                          <h2>Day book</h2>
                        </div>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>Date</th>
                              <th>Type</th>
                              <th>#</th>
                              <th>Description</th>
                              <th className="amount">Debit</th>
                              <th className="amount">Credit</th>
                              <th />
                            </tr>
                          </thead>
                          <tbody>
                            {dayBook.length === 0 ? (
                              <tr>
                                <td colSpan={7} className="empty-cell">
                                  No vouchers yet.
                                </td>
                              </tr>
                            ) : (
                              dayBook.map((entry) => (
                                <tr key={entry.entryId}>
                                  <td className="mono">{entry.entryDate}</td>
                                  <td>{entry.voucherType}</td>
                                  <td className="mono">{entry.voucherNumber}</td>
                                  <td>{entry.description}</td>
                                  <td className="amount mono">{entry.totalDebit}</td>
                                  <td className="amount mono">{entry.totalCredit}</td>
                                  <td>
                                    <button
                                      type="button"
                                      className="button-small"
                                      onClick={() =>
                                        void handleReverse(entry.entryId, entry.entryDate)
                                      }
                                      disabled={busy !== null}
                                    >
                                      Reverse
                                    </button>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </section>

                    <section className="card">
                      <div className="card-heading">
                        <div>
                          <p className="eyebrow">Account detail</p>
                          <h2>General ledger</h2>
                        </div>
                        <label className="inline-field">
                          <span>Account</span>
                          <select
                            value={ledgerAccountId}
                            onChange={(event) => setLedgerAccountId(event.target.value)}
                          >
                            {accounts.map((account) => (
                              <option key={account.id} value={account.id}>
                                {account.code} · {account.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>Date</th>
                              <th>Voucher</th>
                              <th>Description</th>
                              <th className="amount">Debit</th>
                              <th className="amount">Credit</th>
                              <th className="amount">Running</th>
                            </tr>
                          </thead>
                          <tbody>
                            {ledgerRows.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="empty-cell">
                                  No ledger entries.
                                </td>
                              </tr>
                            ) : (
                              ledgerRows.map((row) => (
                                <tr key={`${row.entryId}-${row.lineNo}`}>
                                  <td className="mono">{row.entryDate}</td>
                                  <td>
                                    {row.voucherType} {row.voucherNumber}
                                  </td>
                                  <td>{row.description}</td>
                                  <td className="amount mono">{row.debit}</td>
                                  <td className="amount mono">{row.credit}</td>
                                  <td className="amount mono">{row.runningBalance}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  </div>
                ) : null}

                {tab === 'banking' && canReview ? (
                  <BankingPanel
                    key={selectedOrg.id}
                    organizationId={selectedOrg.id}
                    accounts={accounts}
                  />
                ) : null}

                {tab === 'billing' && canReview ? (
                  <BillingPanel key={selectedOrg.id} organization={selectedOrg} />
                ) : null}

                {tab === 'inbox' && canReview ? <InboxPanel organizations={organizations} /> : null}

                {tab === 'team' && canManageTeam ? (
                  <TeamPanel
                    key={selectedOrgId}
                    organizationId={selectedOrgId}
                    role={selectedOrg.role}
                  />
                ) : null}

                {tab === 'developers' && canManageTeam ? (
                  <DevelopersPanel
                    key={selectedOrgId}
                    organizationId={selectedOrgId}
                    role={selectedOrg.role}
                  />
                ) : null}

                {tab === 'setup' ? (
                  <div className="stack">
                    <section className="card">
                      <div className="card-heading">
                        <div>
                          <p className="eyebrow">Chart of accounts</p>
                          <h2>Accounts</h2>
                        </div>
                        {accounts.length === 0 ? (
                          <div className="inline-actions">
                            <select
                              value={seedTemplate}
                              onChange={(event) =>
                                setSeedTemplate(
                                  event.target.value as (typeof templateGroups)[number],
                                )
                              }
                            >
                              {templateGroups.map((group) => (
                                <option key={group} value={group}>
                                  {group}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="button-primary"
                              onClick={() => void handleSeedAccounts()}
                              disabled={busy !== null}
                            >
                              {busy === 'seed' ? 'Seeding…' : 'Seed chart of accounts'}
                            </button>
                          </div>
                        ) : null}
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>Code</th>
                              <th>Name</th>
                              <th>Type</th>
                              <th>Postable</th>
                            </tr>
                          </thead>
                          <tbody>
                            {accounts.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="empty-cell">
                                  No accounts yet. Seed a template to begin.
                                </td>
                              </tr>
                            ) : (
                              accounts.map((account) => (
                                <tr key={account.id}>
                                  <td className="mono">{account.code}</td>
                                  <td>{account.name}</td>
                                  <td>{account.type}</td>
                                  <td>{account.isPostable ? 'Yes' : 'No'}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </section>

                    <section className="card">
                      <div className="card-heading">
                        <div>
                          <p className="eyebrow">Fiscal years</p>
                          <h2>Create a fiscal year</h2>
                        </div>
                      </div>
                      <form className="form-grid three" onSubmit={handleCreateFiscalYear}>
                        <label className="field">
                          <span>Name</span>
                          <input
                            value={fiscalYearName}
                            onChange={(event) => setFiscalYearName(event.target.value)}
                            required
                            disabled={busy !== null}
                          />
                        </label>
                        <label className="field">
                          <span>Start date</span>
                          <input
                            type="date"
                            value={fiscalYearStart}
                            onChange={(event) => setFiscalYearStart(event.target.value)}
                            required
                            disabled={busy !== null}
                          />
                        </label>
                        <button type="submit" className="button-primary" disabled={busy !== null}>
                          {busy === 'fiscal-year' ? 'Creating…' : 'Create fiscal year'}
                        </button>
                      </form>
                      <div className="table-wrap tight">
                        <table>
                          <thead>
                            <tr>
                              <th>Fiscal year</th>
                              <th>Start</th>
                              <th>End</th>
                              <th>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {fiscalYears.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="empty-cell">
                                  No fiscal years yet.
                                </td>
                              </tr>
                            ) : (
                              fiscalYears.map((year) => (
                                <tr key={year.id}>
                                  <td>{year.name}</td>
                                  <td className="mono">{year.startDate}</td>
                                  <td className="mono">{year.endDate}</td>
                                  <td>{year.status}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </section>

                    <section className="card">
                      <div className="card-heading">
                        <div>
                          <p className="eyebrow">Period control</p>
                          <h2>Periods</h2>
                        </div>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>#</th>
                              <th>Start</th>
                              <th>End</th>
                              <th>Status</th>
                              <th />
                            </tr>
                          </thead>
                          <tbody>
                            {periods.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="empty-cell">
                                  No periods yet.
                                </td>
                              </tr>
                            ) : (
                              periods.map((period) => (
                                <tr key={period.id}>
                                  <td className="mono">{period.periodNo}</td>
                                  <td className="mono">{period.startDate}</td>
                                  <td className="mono">{period.endDate}</td>
                                  <td>
                                    <span
                                      className={
                                        period.status === 'open' ? 'status-open' : 'status-closed'
                                      }
                                    >
                                      {period.status}
                                    </span>
                                  </td>
                                  <td>
                                    {period.status === 'open' ? (
                                      <button
                                        type="button"
                                        className="button-small"
                                        onClick={() => void handlePeriod(period.id, 'close')}
                                        disabled={busy !== null}
                                      >
                                        Close
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        className="button-small"
                                        onClick={() => void handlePeriod(period.id, 'reopen')}
                                        disabled={busy !== null}
                                      >
                                        Reopen
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  </div>
                ) : null}
              </>
            )}
          </>
        ) : null}
      </div>
    </main>
  );
}
