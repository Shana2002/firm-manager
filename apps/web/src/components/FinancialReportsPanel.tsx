import { useEffect, useMemo, useState } from 'react';
import { Decimal } from 'decimal.js';
import { api } from '../lib/api';
import type {
  Account,
  BalanceSheetReport,
  CashFlowReport,
  ExpenseCategoryRow,
  FirmDashboardReport,
  LedgerStatementRow,
  Organization,
  OrganizationDashboard,
  Party,
  PartyStatementRow,
  ProfitAndLossReport,
} from '../lib/types';

interface FinancialReportsPanelProps {
  organization: Organization;
  canViewFirm: boolean;
}

type ReportTab =
  'dashboard' | 'pnl' | 'balance-sheet' | 'cash-flow' | 'expenses' | 'party' | 'ledger';

const tabs: Array<{ key: ReportTab; label: string }> = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'pnl', label: 'Profit & loss' },
  { key: 'balance-sheet', label: 'Balance sheet' },
  { key: 'cash-flow', label: 'Cash flow' },
  { key: 'expenses', label: 'Expenses' },
  { key: 'party', label: 'Party statement' },
  { key: 'ledger', label: 'Ledger' },
];

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function monthStart(date = today()): string {
  return `${date.slice(0, 7)}-01`;
}

function previousMonthRange(from: string, to: string): { from: string; to: string } {
  const start = new Date(`${from}T00:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() - 1);
  const end = new Date(`${to}T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() - 1);

  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

function query(range: { from: string; to: string }): string {
  return `?from=${range.from}&to=${range.to}`;
}

export function FinancialReportsPanel({ organization, canViewFirm }: FinancialReportsPanelProps) {
  const [tab, setTab] = useState<ReportTab>('dashboard');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [compareFrom, setCompareFrom] = useState('');
  const [compareTo, setCompareTo] = useState('');
  const [dashboard, setDashboard] = useState<OrganizationDashboard | null>(null);
  const [firm, setFirm] = useState<FirmDashboardReport | null>(null);
  const [pnl, setPnl] = useState<ProfitAndLossReport | null>(null);
  const [balanceSheet, setBalanceSheet] = useState<BalanceSheetReport | null>(null);
  const [cashFlow, setCashFlow] = useState<CashFlowReport | null>(null);
  const [expenses, setExpenses] = useState<ExpenseCategoryRow[] | null>(null);
  const [parties, setParties] = useState<Party[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [partyId, setPartyId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [statement, setStatement] = useState<PartyStatementRow[] | null>(null);
  const [ledger, setLedger] = useState<LedgerStatementRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const range = useMemo(() => ({ from, to }), [from, to]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      setError(null);

      try {
        if (from > to) {
          throw new Error('The start date must be on or before the end date');
        }

        if (tab === 'dashboard') {
          const result = await api.get<OrganizationDashboard>(
            `/organizations/${organization.id}/dashboard${query(range)}`,
          );
          if (!cancelled) setDashboard(result);

          if (canViewFirm) {
            const firmResult = await api.get<FirmDashboardReport>(`/dashboard/firm${query(range)}`);
            if (!cancelled) setFirm(firmResult);
          }
        } else if (tab === 'pnl') {
          const comparison =
            compareFrom && compareTo ? `&compareFrom=${compareFrom}&compareTo=${compareTo}` : '';
          const result = await api.get<ProfitAndLossReport>(
            `/organizations/${organization.id}/reports/profit-and-loss${query(range)}${comparison}`,
          );
          if (!cancelled) setPnl(result);
        } else if (tab === 'balance-sheet') {
          const result = await api.get<BalanceSheetReport>(
            `/organizations/${organization.id}/reports/balance-sheet?asOf=${to}`,
          );
          if (!cancelled) setBalanceSheet(result);
        } else if (tab === 'cash-flow') {
          const result = await api.get<CashFlowReport>(
            `/organizations/${organization.id}/reports/cash-flow${query(range)}`,
          );
          if (!cancelled) setCashFlow(result);
        } else if (tab === 'expenses') {
          const result = await api.get<ExpenseCategoryRow[]>(
            `/organizations/${organization.id}/reports/expenses${query(range)}`,
          );
          if (!cancelled) setExpenses(result);
        } else if (tab === 'party') {
          const partyList = await api.get<Party[]>(`/organizations/${organization.id}/parties`);
          if (cancelled) return;
          setParties(partyList);
          const selected = partyId || partyList[0]?.id || '';
          if (selected) {
            if (!partyId) setPartyId(selected);
            const result = await api.get<PartyStatementRow[]>(
              `/organizations/${organization.id}/parties/${selected}/statement${query(range)}`,
            );
            if (!cancelled) setStatement(result);
          } else {
            setStatement([]);
          }
        } else if (tab === 'ledger') {
          const accountList = await api.get<Account[]>(
            `/organizations/${organization.id}/accounts`,
          );
          if (cancelled) return;
          setAccounts(accountList);
          const selected = accountId || accountList[0]?.id || '';
          if (selected) {
            if (!accountId) setAccountId(selected);
            const result = await api.get<LedgerStatementRow[]>(
              `/organizations/${organization.id}/reports/ledger?accountId=${selected}&from=${from}&to=${to}`,
            );
            if (!cancelled) setLedger(result);
          } else {
            setLedger([]);
          }
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : 'Could not load report');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [
    accountId,
    canViewFirm,
    compareFrom,
    compareTo,
    from,
    organization.id,
    partyId,
    range,
    tab,
    to,
  ]);

  function setThisMonth() {
    setFrom(monthStart());
    setTo(today());
  }

  function setPreviousMonth() {
    const previous = previousMonthRange(monthStart(), today());
    setFrom(previous.from);
    setTo(previous.to);
  }

  function setComparePrevious() {
    const previous = previousMonthRange(from, to);
    setCompareFrom(previous.from);
    setCompareTo(previous.to);
  }

  return (
    <section className="card">
      <div className="card-heading">
        <div>
          <p className="eyebrow">Financial statements</p>
          <h2>Reports</h2>
          <p className="muted">
            {organization.name} · {organization.currency}
          </p>
        </div>
        <div className="range-fields">
          <label className="inline-field">
            <span>From</span>
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label className="inline-field">
            <span>To</span>
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
          <button type="button" className="button-small" onClick={setThisMonth}>
            This month
          </button>
          <button type="button" className="button-small" onClick={setPreviousMonth}>
            Last month
          </button>
        </div>
      </div>

      <div className="tabs" role="tablist" aria-label="Financial reports">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className={tab === item.key ? 'tab tab-active' : 'tab'}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error ? <div className="notice notice-error">{error}</div> : null}
      {loading ? <div className="loading-card">Loading report…</div> : null}

      {!loading && tab === 'dashboard' && dashboard ? (
        <div className="stack">
          <div className="kpi-grid">
            {[
              ['Income', dashboard.income],
              ['Expenses', dashboard.expenses],
              ['Net', dashboard.net],
              ['Cash', dashboard.cash],
              ['Receivables', dashboard.ar],
              ['Payables', dashboard.ap],
              ['Pending reviews', dashboard.pendingReviews],
              ['Unpaid bills', dashboard.unpaidBills],
            ].map(([label, value]) => (
              <div key={label} className="kpi-card">
                <span className="kpi-label">{label}</span>
                <strong className="kpi-value">{value}</strong>
              </div>
            ))}
          </div>

          {canViewFirm && firm ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Organization</th>
                    <th className="amount">Income</th>
                    <th className="amount">Expenses</th>
                    <th className="amount">Net</th>
                    <th className="amount">AR</th>
                    <th className="amount">AP</th>
                    <th className="amount">Reviews</th>
                    <th className="amount">Unpaid bills</th>
                  </tr>
                </thead>
                <tbody>
                  {firm.rows.map((row) => (
                    <tr key={row.organizationId}>
                      <td>{row.organizationName}</td>
                      <td className="amount mono">{row.income}</td>
                      <td className="amount mono">{row.expenses}</td>
                      <td className="amount mono">{row.net}</td>
                      <td className="amount mono">{row.ar}</td>
                      <td className="amount mono">{row.ap}</td>
                      <td className="amount mono">{row.pendingReviews}</td>
                      <td className="amount mono">{row.unpaidBills}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}

      {!loading && tab === 'pnl' && pnl ? (
        <div className="stack">
          <div className="range-fields">
            <label className="inline-field">
              <span>Compare from</span>
              <input
                type="date"
                value={compareFrom}
                onChange={(event) => setCompareFrom(event.target.value)}
              />
            </label>
            <label className="inline-field">
              <span>Compare to</span>
              <input
                type="date"
                value={compareTo}
                onChange={(event) => setCompareTo(event.target.value)}
              />
            </label>
            <button type="button" className="button-small" onClick={setComparePrevious}>
              Previous period
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th className="amount">Current</th>
                  <th className="amount">Comparison</th>
                  <th className="amount">Difference</th>
                </tr>
              </thead>
              <tbody>
                {pnl.rows.map((row) => {
                  const difference = new Decimal(row.currentAmount)
                    .minus(row.compareAmount)
                    .toFixed(2);

                  return (
                    <tr key={`${row.section}-${row.accountId}`}>
                      <td>
                        <span className="mono">{row.code}</span> · {row.name}
                        <span className="badge">{row.section}</span>
                      </td>
                      <td className="amount mono">{row.currentAmount}</td>
                      <td className="amount mono">{row.compareAmount}</td>
                      <td className="amount mono">{difference}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>Net income</td>
                  <td className="amount mono">{pnl.netIncome}</td>
                  <td className="amount mono">{pnl.compareNetIncome}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      ) : null}

      {!loading && tab === 'balance-sheet' && balanceSheet ? (
        <div className="stack">
          <div className="detail-grid">
            <div>
              <dt>Assets</dt>
              <dd className="mono">{balanceSheet.assetsTotal}</dd>
            </div>
            <div>
              <dt>Liabilities</dt>
              <dd className="mono">{balanceSheet.liabilitiesTotal}</dd>
            </div>
            <div>
              <dt>Equity</dt>
              <dd className="mono">{balanceSheet.equityTotal}</dd>
            </div>
            <div>
              <dt>Balanced</dt>
              <dd>
                <span className={balanceSheet.balanced ? 'status-open' : 'status-closed'}>
                  {balanceSheet.balanced ? 'Yes' : 'No'}
                </span>
              </dd>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Section</th>
                  <th>Account</th>
                  <th className="amount">Amount</th>
                </tr>
              </thead>
              <tbody>
                {balanceSheet.rows.map((row) => (
                  <tr key={`${row.section}-${row.accountId ?? row.code}`}>
                    <td>{row.section}</td>
                    <td>
                      <span className="mono">{row.code}</span> · {row.name}
                    </td>
                    <td className="amount mono">{row.amount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {!loading && tab === 'cash-flow' && cashFlow ? (
        <div className="stack">
          <div className="detail-grid">
            <div>
              <dt>Opening cash</dt>
              <dd className="mono">{cashFlow.openingCash}</dd>
            </div>
            <div>
              <dt>Net change</dt>
              <dd className="mono">{cashFlow.netChange}</dd>
            </div>
            <div>
              <dt>Closing cash</dt>
              <dd className="mono">{cashFlow.closingCash}</dd>
            </div>
            <div>
              <dt>Reconciled</dt>
              <dd>
                <span className={cashFlow.reconciled ? 'status-open' : 'status-closed'}>
                  {cashFlow.reconciled ? 'Yes' : 'No'}
                </span>
              </dd>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="amount">Inflow</th>
                  <th className="amount">Outflow</th>
                  <th className="amount">Net</th>
                </tr>
              </thead>
              <tbody>
                {cashFlow.rows.map((row) => (
                  <tr key={row.category}>
                    <td>{row.category}</td>
                    <td className="amount mono">{row.inflow}</td>
                    <td className="amount mono">{row.outflow}</td>
                    <td className="amount mono">{row.net}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cashFlow.rows.some((row) => row.category === 'other') ? (
            <div className="notice notice-warn">
              Some cash entries have mixed or missing counterpart classifications and are shown as
              other.
            </div>
          ) : null}
        </div>
      ) : null}

      {!loading && tab === 'expenses' && expenses ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th className="amount">Amount</th>
              </tr>
            </thead>
            <tbody>
              {expenses.length === 0 ? (
                <tr>
                  <td colSpan={2} className="empty-cell">
                    No expenses in this range.
                  </td>
                </tr>
              ) : (
                expenses.map((row) => (
                  <tr key={row.accountId}>
                    <td>
                      <span className="mono">{row.code}</span> · {row.name}
                    </td>
                    <td className="amount mono">{row.amount}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : null}

      {!loading && tab === 'party' ? (
        <div className="stack">
          <label className="inline-field">
            <span>Party</span>
            <select value={partyId} onChange={(event) => setPartyId(event.target.value)}>
              <option value="">Select a party</option>
              {parties.map((party) => (
                <option key={party.id} value={party.id}>
                  {party.name}
                </option>
              ))}
            </select>
          </label>
          {statement ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Kind</th>
                    <th>Reference</th>
                    <th>Description</th>
                    <th className="amount">Debit</th>
                    <th className="amount">Credit</th>
                    <th className="amount">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {statement.map((row, index) => (
                    <tr key={`${row.entryDate}-${row.kind}-${row.reference ?? index}`}>
                      <td className="mono">{row.entryDate}</td>
                      <td>{row.kind}</td>
                      <td>{row.reference ?? '—'}</td>
                      <td>{row.description}</td>
                      <td className="amount mono">{row.debit}</td>
                      <td className="amount mono">{row.credit}</td>
                      <td className="amount mono">{row.runningBalance}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}

      {!loading && tab === 'ledger' ? (
        <div className="stack">
          <label className="inline-field">
            <span>Account</span>
            <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
              <option value="">Select an account</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.code} · {account.name}
                </option>
              ))}
            </select>
          </label>
          {ledger ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Voucher</th>
                    <th>Description</th>
                    <th className="amount">Debit</th>
                    <th className="amount">Credit</th>
                    <th className="amount">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((row, index) => (
                    <tr key={`${row.voucherType}-${row.voucherNumber}-${row.lineNo}-${index}`}>
                      <td className="mono">{row.entryDate}</td>
                      <td className="mono">
                        {row.voucherType} {row.voucherNumber}
                      </td>
                      <td>{row.description}</td>
                      <td className="amount mono">{row.debit}</td>
                      <td className="amount mono">{row.credit}</td>
                      <td className="amount mono">{row.runningBalance}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
