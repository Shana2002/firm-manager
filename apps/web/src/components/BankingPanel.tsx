import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Decimal } from 'decimal.js';
import type {
  Account,
  BankAccount,
  BankColumnMapping,
  BankMatch,
  BankMatchCandidate,
  BankReconciliationReport,
  BankStatement,
  BankStatementDetail,
  BankStatementLine,
  BankStatementPreview,
} from '../lib/types';
import { api } from '../lib/api';

interface BankingPanelProps {
  organizationId: string;
  accounts: Account[];
}

const blankMapping: BankColumnMapping = {
  date: '',
  description: '',
  amount: '',
  dateFormat: 'iso',
  decimalSeparator: '.',
};

export function BankingPanel({ organizationId, accounts }: BankingPanelProps) {
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [statements, setStatements] = useState<BankStatement[]>([]);
  const [selectedStatementId, setSelectedStatementId] = useState('');
  const [detail, setDetail] = useState<BankStatementDetail | null>(null);
  const [report, setReport] = useState<BankReconciliationReport | null>(null);
  const [selectedLine, setSelectedLine] = useState<BankStatementLine | null>(null);
  const [candidates, setCandidates] = useState<BankMatchCandidate[]>([]);
  const [preview, setPreview] = useState<BankStatementPreview | null>(null);
  const [csvText, setCsvText] = useState('');
  const [filename, setFilename] = useState('');
  const [mapping, setMapping] = useState<BankColumnMapping>(blankMapping);
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [openingBalance, setOpeningBalance] = useState('');
  const [closingBalance, setClosingBalance] = useState('');
  const [newBankName, setNewBankName] = useState('');
  const [newBankCode, setNewBankCode] = useState('');
  const [ignoreReason, setIgnoreReason] = useState('');
  const [counterAccountId, setCounterAccountId] = useState('');
  const [counterAmount, setCounterAmount] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const selectedAccount = bankAccounts.find((account) => account.id === selectedAccountId);
  const selectedAccountStatements = statements;
  const lineMatches = useMemo(
    () =>
      selectedLine && detail
        ? detail.matches.filter((match) => match.statementLineId === selectedLine.id)
        : [],
    [detail, selectedLine],
  );
  const counterAccounts = accounts.filter(
    (account) =>
      account.isPostable && account.isActive && account.id !== selectedAccount?.ledgerAccountId,
  );

  const loadBankAccounts = useCallback(async () => {
    try {
      const rows = await api.get<BankAccount[]>(`/organizations/${organizationId}/bank-accounts`);
      setBankAccounts(rows);
      setSelectedAccountId((current) =>
        rows.some((row) => row.id === current) ? current : (rows[0]?.id ?? ''),
      );
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load bank accounts');
    }
  }, [organizationId]);

  const loadStatements = useCallback(async () => {
    if (!selectedAccountId) {
      setStatements([]);
      return;
    }

    try {
      const rows = await api.get<BankStatement[]>(
        `/organizations/${organizationId}/bank-statements?paymentAccountId=${selectedAccountId}`,
      );
      setStatements(rows);
      setSelectedStatementId((current) =>
        rows.some((row) => row.id === current) ? current : (rows[0]?.id ?? ''),
      );
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load statements');
    }
  }, [organizationId, selectedAccountId]);

  const loadStatement = useCallback(async () => {
    if (!selectedStatementId) {
      setDetail(null);
      setReport(null);
      setSelectedLine(null);
      setCandidates([]);
      return;
    }

    try {
      const next = await api.get<BankStatementDetail>(
        `/organizations/${organizationId}/bank-statements/${selectedStatementId}`,
      );
      const nextReport = await api.get<BankReconciliationReport>(
        `/organizations/${organizationId}/bank-statements/${selectedStatementId}/report`,
      );
      setDetail(next);
      setReport(nextReport);
      setSelectedLine((current) => {
        if (!current) {
          return next.lines[0] ?? null;
        }
        return next.lines.find((line) => line.id === current.id) ?? next.lines[0] ?? null;
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load statement');
    }
  }, [organizationId, selectedStatementId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadBankAccounts();
  }, [loadBankAccounts]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadStatements();
  }, [loadStatements]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadStatement();
  }, [loadStatement]);

  useEffect(() => {
    if (!selectedLine) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCandidates([]);
      return;
    }

    void api
      .get<BankMatchCandidate[]>(`/bank-statement-lines/${selectedLine.id}/candidates`)
      .then(setCandidates)
      .catch((loadError: unknown) => {
        setError(loadError instanceof Error ? loadError.message : 'Could not load candidates');
      });
  }, [selectedLine]);

  async function handleAddBankAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('bank');
    setError(null);
    setNotice(null);

    try {
      await api.post(`/organizations/${organizationId}/bank-accounts`, {
        name: newBankName.trim(),
        code: newBankCode.trim(),
      });
      setNewBankName('');
      setNewBankCode('');
      setNotice('Bank account created.');
      await loadBankAccounts();
    } catch (createError) {
      setError(
        createError instanceof Error ? createError.message : 'Could not create bank account',
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleFile(file: File | undefined) {
    setError(null);
    setNotice(null);
    setPreview(null);

    if (!file) {
      return;
    }

    if (file.size > 1_000_000) {
      setError('CSV files must be 1 MB or smaller.');
      return;
    }

    const text = await file.text();
    setCsvText(text);
    setFilename(file.name);
  }

  async function runPreview(useMapping: BankColumnMapping | undefined) {
    setBusy('preview');
    setError(null);
    setNotice(null);

    try {
      const result = await api.post<BankStatementPreview>(
        `/organizations/${organizationId}/bank-statements/preview`,
        {
          paymentAccountId: selectedAccountId,
          csvText,
          ...(useMapping ? { mapping: useMapping } : {}),
        },
      );
      setPreview(result);
      setMapping(result.detectedMapping);
      setPeriodStart(result.suggestedPeriodStart ?? '');
      setPeriodEnd(result.suggestedPeriodEnd ?? '');
      setOpeningBalance(result.suggestedOpening ?? '0.00');
      setClosingBalance(result.suggestedClosing ?? '');
    } catch (previewError) {
      setError(previewError instanceof Error ? previewError.message : 'Could not preview CSV');
    } finally {
      setBusy(null);
    }
  }

  async function handleImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('import');
    setError(null);
    setNotice(null);

    try {
      const imported = await api.post<{
        statementId: string;
        insertedCount: number;
        skippedCount: number;
      }>(`/organizations/${organizationId}/bank-statements`, {
        paymentAccountId: selectedAccountId,
        filename,
        csvText,
        mapping,
        periodStart,
        periodEnd,
        openingBalance,
        closingBalance,
      });
      setNotice(
        `Imported ${imported.insertedCount} lines${imported.skippedCount ? `; skipped ${imported.skippedCount}` : ''}.`,
      );
      setPreview(null);
      setCsvText('');
      setFilename('');
      setSelectedStatementId(imported.statementId);
      await loadStatements();
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'Could not import statement');
    } finally {
      setBusy(null);
    }
  }

  async function runAction(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError(null);
    setNotice(null);

    try {
      await action();
      await loadStatement();
      await loadStatements();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  }

  async function handleMatch(candidate: BankMatchCandidate) {
    if (!selectedLine) {
      return;
    }

    await runAction('match', () =>
      api.post(`/bank-statement-lines/${selectedLine.id}/match`, {
        journalLineId: candidate.journalLineId,
        amount: candidate.amount,
      }),
    );
  }

  async function handleCreateEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedLine) {
      return;
    }

    await runAction('create', () =>
      api.post(`/bank-statement-lines/${selectedLine.id}/create-entry`, {
        counterLines: [{ accountId: counterAccountId, amount: counterAmount }],
      }),
    );
    setCounterAmount('');
  }

  async function handleReconcile() {
    if (!detail) {
      return;
    }

    const difference = report?.difference ?? '0.00';
    const hasDifference = !new Decimal(difference).isZero();
    const note = window.prompt(
      hasDifference
        ? `Book and statement differ by ${difference}. A note is required.`
        : 'Reconciliation note (optional):',
      hasDifference ? 'Outstanding bank items' : '',
    );

    if (note === null || (hasDifference && !note.trim())) {
      return;
    }

    await runAction('reconcile', () =>
      api.post(`/organizations/${organizationId}/bank-statements/${detail.id}/reconcile`, {
        note: note || null,
        acknowledgeDifference: hasDifference,
      }),
    );
  }

  async function handleDiscard() {
    if (!detail || !window.confirm('Discard this unreconciled statement and its staging lines?')) {
      return;
    }

    setBusy('discard');
    setError(null);
    setNotice(null);

    try {
      await api.post(`/organizations/${organizationId}/bank-statements/${detail.id}/discard`);
      setSelectedStatementId('');
      setDetail(null);
      setReport(null);
      setNotice('Statement discarded.');
      await loadStatements();
    } catch (discardError) {
      setError(
        discardError instanceof Error ? discardError.message : 'Could not discard statement',
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      {error ? <div className="notice notice-error">{error}</div> : null}
      {notice ? <div className="notice notice-ok">{notice}</div> : null}

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Banking</p>
            <h2>Bank accounts</h2>
          </div>
          <span className="badge">{bankAccounts.length}</span>
        </div>

        <form className="form-grid three" onSubmit={handleAddBankAccount}>
          <label className="field">
            <span>Name</span>
            <input
              value={newBankName}
              onChange={(event) => setNewBankName(event.target.value)}
              maxLength={100}
              required
            />
          </label>
          <label className="field">
            <span>Ledger code</span>
            <input
              value={newBankCode}
              onChange={(event) => setNewBankCode(event.target.value)}
              placeholder="1090"
              maxLength={32}
              required
            />
          </label>
          <div className="inline-actions">
            <button type="submit" className="button-secondary" disabled={busy !== null}>
              {busy === 'bank' ? 'Adding…' : 'Add bank account'}
            </button>
          </div>
        </form>

        {bankAccounts.length === 0 ? (
          <div className="empty-state">No bank accounts yet.</div>
        ) : (
          <label className="field">
            <span>Bank account</span>
            <select
              value={selectedAccountId}
              onChange={(event) => {
                setSelectedAccountId(event.target.value);
                setSelectedStatementId('');
                setPreview(null);
              }}
            >
              {bankAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name} ({account.ledgerCode})
                </option>
              ))}
            </select>
          </label>
        )}
      </section>

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Import</p>
            <h2>CSV statement</h2>
          </div>
        </div>

        {!selectedAccount ? (
          <div className="empty-state">Add or select a bank account first.</div>
        ) : (
          <div className="stack">
            <label className="field">
              <span>Statement CSV</span>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => void handleFile(event.target.files?.[0])}
              />
            </label>
            <div className="inline-actions">
              <button
                type="button"
                className="button-secondary"
                disabled={!csvText || busy !== null}
                onClick={() => void runPreview(undefined)}
              >
                {busy === 'preview' ? 'Previewing…' : 'Preview CSV'}
              </button>
              <button
                type="button"
                className="button-secondary"
                disabled={!csvText || !preview || busy !== null}
                onClick={() => void runPreview(mapping)}
              >
                Validate mapping
              </button>
            </div>

            {preview ? (
              <div className="stack">
                <div className="detail-grid">
                  <div>
                    <span className="kpi-label">Rows</span>
                    <strong>{preview.totals.count}</strong>
                  </div>
                  <div>
                    <span className="kpi-label">Inflow</span>
                    <strong className="mono">{preview.totals.inflow}</strong>
                  </div>
                  <div>
                    <span className="kpi-label">Outflow</span>
                    <strong className="mono">{preview.totals.outflow}</strong>
                  </div>
                  <div>
                    <span className="kpi-label">Net</span>
                    <strong className="mono">{preview.totals.net}</strong>
                  </div>
                  <div>
                    <span className="kpi-label">Duplicate hints</span>
                    <strong>{preview.duplicateHints}</strong>
                  </div>
                </div>

                <div className="form-grid three">
                  <label className="field">
                    <span>Date column</span>
                    <select
                      value={mapping.date}
                      onChange={(event) => setMapping({ ...mapping, date: event.target.value })}
                    >
                      {preview.headers.map((header) => (
                        <option key={header}>{header}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Description column</span>
                    <select
                      value={mapping.description}
                      onChange={(event) =>
                        setMapping({ ...mapping, description: event.target.value })
                      }
                    >
                      {preview.headers.map((header) => (
                        <option key={header}>{header}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Amount column</span>
                    <select
                      value={mapping.amount ?? ''}
                      onChange={(event) =>
                        setMapping({ ...mapping, amount: event.target.value || null })
                      }
                    >
                      <option value="">Use debit/credit</option>
                      {preview.headers.map((header) => (
                        <option key={header}>{header}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Debit column</span>
                    <select
                      value={mapping.debit ?? ''}
                      onChange={(event) =>
                        setMapping({ ...mapping, debit: event.target.value || null })
                      }
                    >
                      <option value="">None</option>
                      {preview.headers.map((header) => (
                        <option key={header}>{header}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Credit column</span>
                    <select
                      value={mapping.credit ?? ''}
                      onChange={(event) =>
                        setMapping({ ...mapping, credit: event.target.value || null })
                      }
                    >
                      <option value="">None</option>
                      {preview.headers.map((header) => (
                        <option key={header}>{header}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Reference column</span>
                    <select
                      value={mapping.reference ?? ''}
                      onChange={(event) =>
                        setMapping({ ...mapping, reference: event.target.value || null })
                      }
                    >
                      <option value="">None</option>
                      {preview.headers.map((header) => (
                        <option key={header}>{header}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Balance column</span>
                    <select
                      value={mapping.balance ?? ''}
                      onChange={(event) =>
                        setMapping({ ...mapping, balance: event.target.value || null })
                      }
                    >
                      <option value="">None</option>
                      {preview.headers.map((header) => (
                        <option key={header}>{header}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Date format</span>
                    <select
                      value={mapping.dateFormat ?? 'iso'}
                      onChange={(event) =>
                        setMapping({
                          ...mapping,
                          dateFormat: event.target.value as BankColumnMapping['dateFormat'],
                        })
                      }
                    >
                      <option value="iso">YYYY-MM-DD</option>
                      <option value="dmy">DD/MM/YYYY</option>
                      <option value="mdy">MM/DD/YYYY</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Decimal separator</span>
                    <select
                      value={mapping.decimalSeparator ?? '.'}
                      onChange={(event) =>
                        setMapping({
                          ...mapping,
                          decimalSeparator: event.target
                            .value as BankColumnMapping['decimalSeparator'],
                        })
                      }
                    >
                      <option value=".">Dot (1,234.56)</option>
                      <option value=",">Comma (1.234,56)</option>
                    </select>
                  </label>
                </div>

                {preview.errors.length ? (
                  <div className="notice notice-error">
                    {preview.errors.slice(0, 5).map((item) => (
                      <div key={`${item.row}-${item.message}`}>
                        Row {item.row ?? '?'}: {item.message}
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Description</th>
                        <th>Reference</th>
                        <th className="amount">Amount</th>
                        <th className="amount">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.slice(0, 20).map((row) => (
                        <tr key={row.lineNo}>
                          <td>{row.date}</td>
                          <td>{row.description}</td>
                          <td>{row.reference ?? '—'}</td>
                          <td className="amount mono">{row.amount}</td>
                          <td className="amount mono">{row.balance ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <form className="form-grid three" onSubmit={handleImport}>
                  <label className="field">
                    <span>Period start</span>
                    <input
                      type="date"
                      value={periodStart}
                      onChange={(event) => setPeriodStart(event.target.value)}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Period end</span>
                    <input
                      type="date"
                      value={periodEnd}
                      onChange={(event) => setPeriodEnd(event.target.value)}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Opening balance</span>
                    <input
                      value={openingBalance}
                      onChange={(event) => setOpeningBalance(event.target.value)}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Closing balance</span>
                    <input
                      value={closingBalance}
                      onChange={(event) => setClosingBalance(event.target.value)}
                      required
                    />
                  </label>
                  <div className="inline-actions">
                    <button type="submit" className="button-primary" disabled={busy !== null}>
                      {busy === 'import' ? 'Importing…' : 'Import statement'}
                    </button>
                  </div>
                </form>
              </div>
            ) : null}
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Reconcile</p>
            <h2>Statements</h2>
          </div>
          <span className="badge">{selectedAccountStatements.length}</span>
        </div>

        {statements.length === 0 ? (
          <div className="empty-state">No statements imported for this bank account.</div>
        ) : (
          <div className="stack">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Period</th>
                    <th>File</th>
                    <th className="amount">Closing</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {statements.map((statement) => (
                    <tr
                      key={statement.id}
                      className={statement.id === selectedStatementId ? 'selected-row' : undefined}
                      onClick={() => setSelectedStatementId(statement.id)}
                    >
                      <td>
                        {statement.periodStart} → {statement.periodEnd}
                      </td>
                      <td>{statement.filename}</td>
                      <td className="amount mono">{statement.closingBalance}</td>
                      <td>
                        <span
                          className={
                            statement.status === 'reconciled' ? 'chip chip-ok' : 'chip chip-muted'
                          }
                        >
                          {statement.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {detail ? (
              <div className="stack">
                <div className="kpi-grid">
                  <div className="kpi-card">
                    <span className="kpi-label">Statement closing</span>
                    <strong className="kpi-value mono">{detail.closingBalance}</strong>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">Live book closing</span>
                    <strong className="kpi-value mono">
                      {report?.liveBookClosingBalance ?? '—'}
                    </strong>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">Difference</span>
                    <strong className="kpi-value mono">{report?.difference ?? '—'}</strong>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">Unmatched book</span>
                    <strong className="kpi-value mono">
                      {report
                        ? `${report.unmatchedBook.count} / ${report.unmatchedBook.amount}`
                        : '—'}
                    </strong>
                  </div>
                </div>

                <div className="inline-actions">
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={busy !== null || detail.status !== 'imported'}
                    onClick={() =>
                      void runAction('auto', () =>
                        api.post(
                          `/organizations/${organizationId}/bank-statements/${detail.id}/auto-match`,
                        ),
                      )
                    }
                  >
                    {busy === 'auto' ? 'Matching…' : 'Auto-match'}
                  </button>
                  <button
                    type="button"
                    className="button-primary"
                    disabled={busy !== null || detail.status !== 'imported'}
                    onClick={() => void handleReconcile()}
                  >
                    {busy === 'reconcile' ? 'Reconciling…' : 'Mark reconciled'}
                  </button>
                  <button
                    type="button"
                    className="button-ghost"
                    disabled={busy !== null || detail.status === 'reconciled'}
                    onClick={() => void handleDiscard()}
                  >
                    Discard statement
                  </button>
                </div>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Description</th>
                        <th className="amount">Amount</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.lines.map((line) => (
                        <tr
                          key={line.id}
                          className={line.id === selectedLine?.id ? 'selected-row' : undefined}
                          onClick={() => setSelectedLine(line)}
                        >
                          <td>{line.transactionDate}</td>
                          <td>{line.description}</td>
                          <td className="amount mono">{line.amount}</td>
                          <td>
                            <span
                              className={
                                line.status === 'matched'
                                  ? 'chip chip-ok'
                                  : line.status === 'ignored'
                                    ? 'chip chip-muted'
                                    : 'chip chip-error'
                              }
                            >
                              {line.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {selectedLine ? (
                  <section className="card">
                    <div className="card-heading">
                      <div>
                        <p className="eyebrow">Selected line</p>
                        <h3>{selectedLine.description}</h3>
                      </div>
                      <span className="badge mono">{selectedLine.amount}</span>
                    </div>

                    <div className="match-grid">
                      <div className="stack">
                        <h4>Book candidates</h4>
                        {candidates.length === 0 ? (
                          <div className="empty-state">No unmatched journal lines nearby.</div>
                        ) : (
                          <div className="table-wrap">
                            <table>
                              <thead>
                                <tr>
                                  <th>Date</th>
                                  <th>Description</th>
                                  <th className="amount">Remaining</th>
                                  <th />
                                </tr>
                              </thead>
                              <tbody>
                                {candidates.map((candidate) => (
                                  <tr key={candidate.journalLineId}>
                                    <td>{candidate.entryDate}</td>
                                    <td>{candidate.description}</td>
                                    <td className="amount mono">{candidate.remainingAmount}</td>
                                    <td>
                                      <button
                                        type="button"
                                        className="button-small"
                                        disabled={busy !== null || detail.status !== 'imported'}
                                        onClick={() => void handleMatch(candidate)}
                                      >
                                        Match
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {lineMatches.length ? (
                          <div className="stack">
                            <h4>Matches</h4>
                            {lineMatches.map((match: BankMatch) => (
                              <div className="inline-actions" key={match.id}>
                                <span className="mono">
                                  {match.amount} · {match.source}
                                </span>
                                <button
                                  type="button"
                                  className="button-small"
                                  disabled={busy !== null || detail.status !== 'imported'}
                                  onClick={() =>
                                    void runAction('unmatch', () =>
                                      api.post(`/bank-statement-lines/${selectedLine.id}/unmatch`, {
                                        matchId: match.id,
                                      }),
                                    )
                                  }
                                >
                                  Unmatch
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>

                      <div className="stack">
                        <h4>Create a voucher</h4>
                        <form className="stack" onSubmit={handleCreateEntry}>
                          <label className="field">
                            <span>Counter account</span>
                            <select
                              value={counterAccountId}
                              onChange={(event) => setCounterAccountId(event.target.value)}
                              required
                            >
                              <option value="">Select account</option>
                              {counterAccounts.map((account) => (
                                <option key={account.id} value={account.id}>
                                  {account.code} — {account.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="field">
                            <span>Amount</span>
                            <input
                              value={counterAmount}
                              onChange={(event) => setCounterAmount(event.target.value)}
                              required
                            />
                          </label>
                          <button
                            type="submit"
                            className="button-primary"
                            disabled={
                              busy !== null ||
                              detail.status !== 'imported' ||
                              selectedLine.status !== 'unmatched'
                            }
                          >
                            {busy === 'create' ? 'Posting…' : 'Post voucher'}
                          </button>
                        </form>

                        <h4>Ignore line</h4>
                        <form
                          className="inline-actions"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void runAction('ignore', () =>
                              api.post(`/bank-statement-lines/${selectedLine.id}/ignore`, {
                                ignored: true,
                                reason: ignoreReason,
                              }),
                            );
                          }}
                        >
                          <input
                            value={ignoreReason}
                            onChange={(event) => setIgnoreReason(event.target.value)}
                            placeholder="Reason"
                            required
                          />
                          <button
                            type="submit"
                            className="button-secondary"
                            disabled={busy !== null || detail.status !== 'imported'}
                          >
                            Ignore
                          </button>
                        </form>
                      </div>
                    </div>
                  </section>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}
