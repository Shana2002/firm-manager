import type { ReactNode } from 'react';
import { kindLabels, settlementLabels, statusClass, statusLabels } from '../lib/collection-labels';
import type { CollectionLedgerOption, CollectionTransactionDetail } from '../lib/types';
import { AttachmentGallery } from './AttachmentGallery';

interface CollectionDetailCardProps {
  detail: CollectionTransactionDetail;
  ledgers: CollectionLedgerOption[];
  children?: ReactNode;
}

function ledgerName(id: string | null, ledgers: CollectionLedgerOption[]): string {
  if (!id) {
    return 'Not selected';
  }

  const ledger = ledgers.find((item) => item.id === id);

  return ledger ? `${ledger.code} · ${ledger.name}` : id;
}

function formatDate(value: string | null): string {
  if (!value) {
    return '—';
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function CollectionDetailCard({ detail, ledgers, children }: CollectionDetailCardProps) {
  return (
    <section className="card">
      <div className="card-heading">
        <div>
          <p className="eyebrow">
            {kindLabels[detail.kind]} · {detail.currency}
          </p>
          <h2>{detail.description}</h2>
          <p className="muted">
            {detail.organizationName ?? 'Organization'} · billed {detail.billingDate}
          </p>
        </div>
        <span className={statusClass(detail.status)}>{statusLabels[detail.status]}</span>
      </div>

      <dl className="detail-grid">
        <div>
          <dt>Amount</dt>
          <dd className="mono">{detail.amount}</dd>
        </div>
        <div>
          <dt>Payment status</dt>
          <dd>{settlementLabels[detail.settlement]}</dd>
        </div>
        <div>
          <dt>Suggested ledger</dt>
          <dd>{ledgerName(detail.suggestedLedgerId, ledgers)}</dd>
        </div>
        <div>
          <dt>Final ledger</dt>
          <dd>{ledgerName(detail.ledgerId, ledgers)}</dd>
        </div>
        <div>
          <dt>Paid</dt>
          <dd className="mono">{detail.paidAmount}</dd>
        </div>
        <div>
          <dt>Outstanding</dt>
          <dd className="mono">{detail.outstandingAmount}</dd>
        </div>
        <div>
          <dt>Submitted</dt>
          <dd>{formatDate(detail.submittedAt)}</dd>
        </div>
        <div>
          <dt>Reviewed</dt>
          <dd>{formatDate(detail.reviewedAt)}</dd>
        </div>
        {detail.partyName ? (
          <div>
            <dt>Vendor / customer</dt>
            <dd>{detail.partyName}</dd>
          </div>
        ) : null}
      </dl>

      <AttachmentGallery attachments={detail.attachments} />

      {detail.comments.length > 0 ? (
        <div className="comment-list">
          <h3>Conversation</h3>
          {detail.comments.map((comment) => (
            <div key={comment.id} className="comment">
              <span className="badge">{comment.kind.replace('_', ' ')}</span>
              <p>{comment.body}</p>
              <small className="muted">{formatDate(comment.createdAt)}</small>
            </div>
          ))}
        </div>
      ) : null}

      {detail.payments.length > 0 ? (
        <div className="table-wrap tight">
          <table>
            <thead>
              <tr>
                <th>Paid on</th>
                <th>Method</th>
                <th className="amount">Amount</th>
              </tr>
            </thead>
            <tbody>
              {detail.payments.map((payment) => (
                <tr key={payment.id}>
                  <td className="mono">{payment.paidOn}</td>
                  <td>{payment.method}</td>
                  <td className="amount mono">{payment.amount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {children ? <div className="stack detail-actions">{children}</div> : null}
    </section>
  );
}
