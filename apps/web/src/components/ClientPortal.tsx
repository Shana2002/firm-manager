import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { kindLabels, statusClass, statusLabels } from '../lib/collection-labels';
import type {
  CollectionLedgerOption,
  CollectionTransactionDetail,
  CollectionTransactionSummary,
  Organization,
} from '../lib/types';
import { CollectionDetailCard } from './CollectionDetailCard';
import { SubmissionForm } from './SubmissionForm';

interface ClientPortalProps {
  organization: Organization;
}

interface CollectionOptions {
  ledgers: CollectionLedgerOption[];
}

type View = 'list' | 'create' | 'detail' | 'edit';

export function ClientPortal({ organization }: ClientPortalProps) {
  const [items, setItems] = useState<CollectionTransactionSummary[]>([]);
  const [ledgers, setLedgers] = useState<CollectionLedgerOption[]>([]);
  const [view, setView] = useState<View>('list');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CollectionTransactionDetail | null>(null);
  const [comment, setComment] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const [list, options] = await Promise.all([
        api.get<CollectionTransactionSummary[]>(`/organizations/${organization.id}/transactions`),
        api.get<CollectionOptions>(`/organizations/${organization.id}/collection-options`),
      ]);

      setItems(list);
      setLedgers(options.ledgers);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load your submissions');
    } finally {
      setLoading(false);
    }
  }, [organization.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadList();
  }, [loadList]);

  const loadDetail = useCallback(async (transactionId: string) => {
    setError(null);

    try {
      const result = await api.get<CollectionTransactionDetail>(`/transactions/${transactionId}`);
      setDetail(result);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load the submission');
    }
  }, []);

  async function openDetail(transactionId: string) {
    setSelectedId(transactionId);
    setView('detail');
    setDetail(null);
    await loadDetail(transactionId);
  }

  async function handleComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedId || !comment.trim()) {
      return;
    }

    setBusy(true);
    setError(null);

    try {
      await api.post(`/transactions/${selectedId}/comments`, { body: comment.trim() });
      setComment('');
      await loadDetail(selectedId);
    } catch (commentError) {
      setError(commentError instanceof Error ? commentError.message : 'Could not add comment');
    } finally {
      setBusy(false);
    }
  }

  function handleSaved() {
    setView('list');
    setDetail(null);
    setSelectedId(null);
    setNotice('Submission sent to your accountant.');
    void loadList();
  }

  if (loading && items.length === 0) {
    return <div className="loading-card">Loading submissions…</div>;
  }

  if (view === 'create') {
    return (
      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">New submission</p>
            <h2>Send an expense or income</h2>
          </div>
        </div>
        <SubmissionForm
          organization={organization}
          onSaved={handleSaved}
          onCancel={() => setView('list')}
        />
      </section>
    );
  }

  if (view === 'edit' && detail) {
    return (
      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Needs info</p>
            <h2>Update and resubmit</h2>
          </div>
        </div>
        <SubmissionForm
          organization={organization}
          existing={detail}
          onSaved={handleSaved}
          onCancel={() => setView('detail')}
        />
      </section>
    );
  }

  if (view === 'detail' && selectedId) {
    return (
      <div className="stack">
        <button type="button" className="button-ghost" onClick={() => setView('list')}>
          ← Back to submissions
        </button>
        {error ? <div className="notice notice-error">{error}</div> : null}
        {!detail ? (
          <div className="loading-card">Loading submission…</div>
        ) : (
          <CollectionDetailCard detail={detail} ledgers={ledgers}>
            {detail.status === 'draft' || detail.status === 'needs_info' ? (
              <button type="button" className="button-primary" onClick={() => setView('edit')}>
                Edit and resubmit
              </button>
            ) : null}
            {detail.status !== 'approved' && detail.status !== 'rejected' ? (
              <form className="inline-actions" onSubmit={(event) => void handleComment(event)}>
                <input
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                  placeholder="Add a note for your accountant"
                  disabled={busy}
                />
                <button type="submit" className="button-ghost" disabled={busy || !comment.trim()}>
                  {busy ? 'Sending…' : 'Add note'}
                </button>
              </form>
            ) : null}
          </CollectionDetailCard>
        )}
      </div>
    );
  }

  return (
    <div className="stack">
      {error ? <div className="notice notice-error">{error}</div> : null}
      {notice ? <div className="notice notice-ok">{notice}</div> : null}

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Client portal</p>
            <h2>Your submissions</h2>
            <p className="muted">
              Send receipts and income to {organization.firmName}; your accountant reviews and posts
              them.
            </p>
          </div>
          <button type="button" className="button-primary" onClick={() => setView('create')}>
            New submission
          </button>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Description</th>
                <th className="amount">Amount</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-cell">
                    No submissions yet. Send your first expense or income.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id}>
                    <td className="mono">{item.billingDate}</td>
                    <td>{kindLabels[item.kind]}</td>
                    <td>{item.description}</td>
                    <td className="amount mono">{item.amount}</td>
                    <td>
                      <span className={statusClass(item.status)}>{statusLabels[item.status]}</span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="button-small"
                        onClick={() => void openDetail(item.id)}
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
