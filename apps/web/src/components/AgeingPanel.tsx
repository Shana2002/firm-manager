import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { AgeingReport } from '../lib/types';

interface AgeingPanelProps {
  organizationId: string;
}

export function AgeingPanel({ organizationId }: AgeingPanelProps) {
  const [kind, setKind] = useState<'receivables' | 'payables'>('receivables');
  const [report, setReport] = useState<AgeingReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);

    try {
      const result = await api.get<AgeingReport>(`/organizations/${organizationId}/ageing/${kind}`);
      setReport(result);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load ageing');
    }
  }, [kind, organizationId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <div className="stack">
      {error ? <div className="notice notice-error">{error}</div> : null}
      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Sub-ledger</p>
            <h2>Ageing</h2>
          </div>
          <label className="inline-field">
            <span>Report</span>
            <select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
              <option value="receivables">Receivables</option>
              <option value="payables">Payables</option>
            </select>
          </label>
        </div>

        {!report ? (
          <div className="loading-card">Loading ageing…</div>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Party</th>
                    <th className="amount">Current</th>
                    <th className="amount">1–30</th>
                    <th className="amount">31–60</th>
                    <th className="amount">61–90</th>
                    <th className="amount">90+</th>
                    <th className="amount">Credits</th>
                    <th className="amount">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="empty-cell">
                        Nothing outstanding.
                      </td>
                    </tr>
                  ) : (
                    report.rows.map((row) => (
                      <tr key={row.partyId}>
                        <td>{row.partyName}</td>
                        <td className="amount mono">{row.current}</td>
                        <td className="amount mono">{row.days1To30}</td>
                        <td className="amount mono">{row.days31To60}</td>
                        <td className="amount mono">{row.days61To90}</td>
                        <td className="amount mono">{row.daysOver90}</td>
                        <td className="amount mono">{row.credits}</td>
                        <td className="amount mono">{row.total}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="detail-grid">
              <div>
                <dt>Sub-ledger</dt>
                <dd className="mono">{report.subledgerTotal}</dd>
              </div>
              <div>
                <dt>Control account</dt>
                <dd className="mono">{report.controlBalance}</dd>
              </div>
              <div>
                <dt>Unreconciled</dt>
                <dd className="mono">{report.unreconciled}</dd>
              </div>
            </div>
            {report.unreconciled !== '0.00' ? (
              <div className="notice notice-warn">
                The control account includes movements that are not in documents (for example
                collection postings or opening balances). The difference is shown explicitly.
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
