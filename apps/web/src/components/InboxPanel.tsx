import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { kindLabels, statusClass, statusLabels } from '../lib/collection-labels';
import type {
  CollectionKind,
  CollectionLedgerOption,
  CollectionPaymentAccount,
  CollectionTransactionDetail,
  CollectionTransactionSummary,
  Organization,
} from '../lib/types';
import { CollectionDetailCard } from './CollectionDetailCard';

interface InboxPanelProps {
  organizations: Organization[];
}

interface CollectionOptions {
  ledgers: CollectionLedgerOption[];
  paymentAccounts: CollectionPaymentAccount[];
}

interface ReviewState {
  action: 'approve' | 'reject' | 'request_info';
  ledgerId: string;
  comment: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function InboxPanel({ organizations }: InboxPanelProps) {
  const [items, setItems] = useState<CollectionTransactionSummary[]>([]);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [organizationFilter, setOrganizationFilter] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CollectionTransactionDetail | null>(null);
  const [detailLedgers, setDetailLedgers] = useState<CollectionLedgerOption[]>([]);
  const [paymentAccounts, setPaymentAccounts] = useState<CollectionPaymentAccount[]>([]);
  const [review, setReview] = useState<ReviewState>({
    action: 'approve',
    ledgerId: '',
    comment: '',
  });
  const [comment, setComment] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const [method, setMethod] = useState('bank transfer');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadInbox = useCallback(async () => {
    setError(null);

    try {
      const params = new URLSearchParams();

      if (statusFilter !== 'pending') {
        params.set('status', statusFilter);
      }
      if (organizationFilter) {
        params.set('organizationId', organizationFilter);
      }

      const query = params.toString();
      const list = await api.get<CollectionTransactionSummary[]>(
        `/inbox${query ? `?${query}` : ''}`,
      );
      setItems(list);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load the inbox');
    }
  }, [organizationFilter, statusFilter]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadInbox();
  }, [loadInbox]);

  const loadDetail = useCallback(async (transactionId: string) => {
    setError(null);

    try {
      const result = await api.get<CollectionTransactionDetail>(`/transactions/${transactionId}`);
      const options = await api.get<CollectionOptions>(
        `/organizations/${result.organizationId}/collection-options`,
      );

      setDetail(result);
      setDetailLedgers(options.ledgers);
      setPaymentAccounts(options.paymentAccounts);
      setReview({
        action: 'approve',
        ledgerId: '',
        comment: '',
      });
      setPaymentAmount(result.outstandingAmount);
      setPaymentAccountId(options.paymentAccounts[0]?.id ?? '');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load the submission');
    }
  }, []);

  async function openDetail(transactionId: string) {
    setSelectedId(transactionId);
    setDetail(null);
    await loadDetail(transactionId);
  }

  function ledgerOptions(kind: CollectionKind): CollectionLedgerOption[] {
    return detailLedgers.filter((ledger) => ledger.type === kind);
  }

  async function handleReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedId || !detail) {
      return;
    }

    setBusy('review');
    setError(null);
    setNotice(null);

    try {
      await api.post(`/transactions/${selectedId}/review`, {
        action: review.action,
        ...(review.action === 'approve' ? { ledgerId: review.ledgerId } : {}),
        ...(review.comment.trim() ? { comment: review.comment.trim() } : {}),
      });
      setNotice(
        review.action === 'approve'
          ? 'Submission approved and posted.'
          : review.action === 'reject'
            ? 'Submission rejected.'
            : 'Information requested from the client.',
      );
      setReview({ action: 'approve', ledgerId: '', comment: '' });
      await loadDetail(selectedId);
      await loadInbox();
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : 'Could not review submission');
    } finally {
      setBusy(null);
    }
  }

  async function handleComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedId || !comment.trim()) {
      return;
    }

    setBusy('comment');
    setError(null);

    try {
      await api.post(`/transactions/${selectedId}/comments`, { body: comment.trim() });
      setComment('');
      await loadDetail(selectedId);
    } catch (commentError) {
      setError(commentError instanceof Error ? commentError.message : 'Could not add comment');
    } finally {
      setBusy(null);
    }
  }

  async function handlePayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedId) {
      return;
    }

    setBusy('payment');
    setError(null);
    setNotice(null);

    try {
      await api.post(`/transactions/${selectedId}/payments`, {
        amount: paymentAmount,
        paidOn,
        method,
        paymentAccountId,
        clientRequestId: crypto.randomUUID(),
      });
      setNotice('Payment recorded and settled.');
      await loadDetail(selectedId);
      await loadInbox();
    } catch (paymentError) {
      setError(paymentError instanceof Error ? paymentError.message : 'Could not record payment');
    } finally {
      setBusy(null);
    }
  }

  if (selectedId) {
    return (
      <div className="stack">
        <button type="button" className="button-ghost" onClick={() => setSelectedId(null)}>
          ← Back to inbox
        </button>
        {error ? <div className="notice notice-error">{error}</div> : null}
        {notice ? <div className="notice notice-ok">{notice}</div> : null}
        {!detail ? (
          <div className="loading-card">Loading submission…</div>
        ) : (
          <CollectionDetailCard detail={detail} ledgers={detailLedgers}>
            {detail.status === 'submitted' ? (
              <form className="stack" onSubmit={(event) => void handleReview(event)}>
                <h3>Review</h3>
                <div className="form-grid three">
                  <label className="field">
                    <span>Action</span>
                    <select
                      value={review.action}
                      onChange={(event) =>
                        setReview((current) => ({
                          ...current,
                          action: event.target.value as ReviewState['action'],
                        }))
                      }
                      disabled={busy !== null}
                    >
                      <option value="approve">Approve and post</option>
                      <option value="request_info">Request info</option>
                      <option value="reject">Reject</option>
                    </select>
                  </label>
                  {review.action === 'approve' ? (
                    <label className="field">
                      <span>Final ledger</span>
                      <select
                        value={review.ledgerId}
                        onChange={(event) =>
                          setReview((current) => ({ ...current, ledgerId: event.target.value }))
                        }
                        required
                        disabled={busy !== null}
                      >
                        <option value="">Select a ledger</option>
                        {ledgerOptions(detail.kind).map((ledger) => (
                          <option key={ledger.id} value={ledger.id}>
                            {ledger.code} · {ledger.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  <label className="field">
                    <span>Comment {review.action === 'request_info' ? '(required)' : ''}</span>
                    <input
                      value={review.comment}
                      onChange={(event) =>
                        setReview((current) => ({ ...current, comment: event.target.value }))
                      }
                      required={review.action === 'request_info'}
                      disabled={busy !== null}
                    />
                  </label>
                </div>
                <button type="submit" className="button-primary" disabled={busy !== null}>
                  {busy === 'review' ? 'Saving…' : 'Save review'}
                </button>
              </form>
            ) : null}

            {detail.status === 'approved' &&
            (detail.settlement === 'unpaid' || detail.settlement === 'paid_owner') &&
            detail.outstandingAmount !== '0.00' ? (
              <form className="stack" onSubmit={(event) => void handlePayment(event)}>
                <h3>Record payment</h3>
                <div className="form-grid three">
                  <label className="field">
                    <span>Amount</span>
                    <input
                      value={paymentAmount}
                      onChange={(event) => setPaymentAmount(event.target.value)}
                      inputMode="decimal"
                      required
                      disabled={busy !== null}
                    />
                  </label>
                  <label className="field">
                    <span>Paid on</span>
                    <input
                      type="date"
                      value={paidOn}
                      onChange={(event) => setPaidOn(event.target.value)}
                      required
                      disabled={busy !== null}
                    />
                  </label>
                  <label className="field">
                    <span>Method</span>
                    <input
                      value={method}
                      onChange={(event) => setMethod(event.target.value)}
                      required
                      disabled={busy !== null}
                    />
                  </label>
                </div>
                <label className="field">
                  <span>Payment account</span>
                  <select
                    value={paymentAccountId}
                    onChange={(event) => setPaymentAccountId(event.target.value)}
                    required
                    disabled={busy !== null}
                  >
                    <option value="">Select an account</option>
                    {paymentAccounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.name} · {account.kind}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" className="button-primary" disabled={busy !== null}>
                  {busy === 'payment' ? 'Posting…' : 'Record payment'}
                </button>
              </form>
            ) : null}

            {detail.status !== 'approved' && detail.status !== 'rejected' ? (
              <form className="inline-actions" onSubmit={(event) => void handleComment(event)}>
                <input
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                  placeholder="Add a comment"
                  disabled={busy !== null}
                />
                <button
                  type="submit"
                  className="button-ghost"
                  disabled={busy !== null || !comment.trim()}
                >
                  Add comment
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
            <p className="eyebrow">Review queue</p>
            <h2>Client submissions</h2>
          </div>
          <div className="range-fields">
            <label className="inline-field">
              <span>Status</span>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                <option value="pending">Pending</option>
                <option value="submitted">Submitted</option>
                <option value="needs_info">Needs info</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
            </label>
            <label className="inline-field">
              <span>Organization</span>
              <select
                value={organizationFilter}
                onChange={(event) => setOrganizationFilter(event.target.value)}
              >
                <option value="">All organizations</option>
                {organizations.map((organization) => (
                  <option key={organization.id} value={organization.id}>
                    {organization.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Organization</th>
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
                  <td colSpan={7} className="empty-cell">
                    Nothing in the queue.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.organizationName ?? 'Organization'}</td>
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
                        Review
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
