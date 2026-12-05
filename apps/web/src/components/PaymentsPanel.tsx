import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Decimal } from 'decimal.js';
import { api } from '../lib/api';
import { formatDocumentNumber } from '../lib/billing-labels';
import type { DocumentSummary, Party, PartyPayment, PaymentDirection } from '../lib/types';

interface PaymentsPanelProps {
  organizationId: string;
}

interface PaymentAccount {
  id: string;
  name: string;
  kind: string;
}

interface CollectionOptions {
  paymentAccounts: PaymentAccount[];
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function PaymentsPanel({ organizationId }: PaymentsPanelProps) {
  const [payments, setPayments] = useState<PartyPayment[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [accounts, setAccounts] = useState<PaymentAccount[]>([]);
  const [openDocuments, setOpenDocuments] = useState<DocumentSummary[]>([]);
  const [direction, setDirection] = useState<PaymentDirection>('receipt');
  const [partyId, setPartyId] = useState('');
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const [method, setMethod] = useState('bank transfer');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadBase = useCallback(async () => {
    setError(null);

    try {
      const [paymentList, partyList, options] = await Promise.all([
        api.get<PartyPayment[]>(`/organizations/${organizationId}/party-payments`),
        api.get<Party[]>(`/organizations/${organizationId}/parties`),
        api.get<CollectionOptions>(`/organizations/${organizationId}/collection-options`),
      ]);

      setPayments(paymentList);
      setParties(partyList);
      setAccounts(options.paymentAccounts);
      setPartyId((current) => current || partyList[0]?.id || '');
      setPaymentAccountId((current) => current || options.paymentAccounts[0]?.id || '');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load payments');
    }
  }, [organizationId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadBase();
  }, [loadBase]);

  const availableParties = parties.filter(
    (party) =>
      party.isActive &&
      (direction === 'receipt'
        ? party.kind === 'customer' || party.kind === 'both'
        : party.kind === 'vendor' || party.kind === 'both'),
  );

  const loadOpenDocuments = useCallback(async () => {
    if (!partyId) {
      setOpenDocuments([]);
      return;
    }

    try {
      const docType = direction === 'receipt' ? 'sales_invoice' : 'purchase_bill';
      const documents = await api.get<DocumentSummary[]>(
        `/organizations/${organizationId}/documents?docType=${docType}&partyId=${partyId}&status=open`,
      );
      setOpenDocuments(documents);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load open documents');
    }
  }, [direction, organizationId, partyId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadOpenDocuments();
  }, [loadOpenDocuments]);

  const allocated = Object.values(allocations).reduce(
    (sum, value) => (value ? sum.plus(new Decimal(value)) : sum),
    new Decimal(0),
  );
  const remaining = new Decimal(amount || '0').minus(allocated);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const payloadAllocations = openDocuments
        .map((document) => ({
          documentId: document.id,
          amount: allocations[document.id] ?? '',
        }))
        .filter((allocation) => allocation.amount && !/^0(\.0{1,2})?$/.test(allocation.amount))
        .map((allocation) => ({
          documentId: allocation.documentId,
          amount: allocation.amount,
        }));

      await api.post(`/organizations/${organizationId}/party-payments`, {
        partyId,
        direction,
        amount,
        paidOn,
        method,
        paymentAccountId,
        allocations: payloadAllocations,
        clientRequestId: crypto.randomUUID(),
      });

      setNotice('Payment recorded.');
      setAmount('');
      setAllocations({});
      await loadBase();
      await loadOpenDocuments();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not record payment');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {error ? <div className="notice notice-error">{error}</div> : null}
      {notice ? <div className="notice notice-ok">{notice}</div> : null}

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Cash application</p>
            <h2>Record a receipt or payment</h2>
          </div>
        </div>
        <form className="stack" onSubmit={(event) => void submit(event)}>
          <div className="form-grid three">
            <label className="field">
              <span>Direction</span>
              <select
                value={direction}
                onChange={(event) => {
                  setDirection(event.target.value as PaymentDirection);
                  setPartyId('');
                  setAllocations({});
                }}
                disabled={busy}
              >
                <option value="receipt">Receipt from customer</option>
                <option value="payment">Payment to vendor</option>
              </select>
            </label>
            <label className="field">
              <span>Party</span>
              <select
                value={partyId}
                onChange={(event) => setPartyId(event.target.value)}
                required
                disabled={busy}
              >
                <option value="">Select a party</option>
                {availableParties.map((party) => (
                  <option key={party.id} value={party.id}>
                    {party.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Amount</span>
              <input
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                inputMode="decimal"
                required
                disabled={busy}
              />
            </label>
            <label className="field">
              <span>Date</span>
              <input
                type="date"
                value={paidOn}
                onChange={(event) => setPaidOn(event.target.value)}
                required
                disabled={busy}
              />
            </label>
            <label className="field">
              <span>Method</span>
              <input
                value={method}
                onChange={(event) => setMethod(event.target.value)}
                required
                disabled={busy}
              />
            </label>
            <label className="field">
              <span>Account</span>
              <select
                value={paymentAccountId}
                onChange={(event) => setPaymentAccountId(event.target.value)}
                required
                disabled={busy}
              >
                <option value="">Select an account</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} · {account.kind}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <section className="card">
            <div className="card-heading">
              <div>
                <p className="eyebrow">Allocate</p>
                <h3>Open documents</h3>
              </div>
              <span className="badge">
                Allocated {allocated.toFixed(2)} · remaining {remaining.toFixed(2)}
              </span>
            </div>
            {openDocuments.length === 0 ? (
              <p className="muted">
                No open documents for this party. The amount will stay as credit.
              </p>
            ) : (
              <div className="table-wrap tight">
                <table>
                  <thead>
                    <tr>
                      <th>Document</th>
                      <th className="amount">Outstanding</th>
                      <th className="amount">Allocate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {openDocuments.map((document) => (
                      <tr key={document.id}>
                        <td className="mono">
                          {formatDocumentNumber(
                            document.docType,
                            document.number,
                            document.issueDate,
                          )}
                        </td>
                        <td className="amount mono">{document.outstandingAmount}</td>
                        <td className="amount">
                          <input
                            value={allocations[document.id] ?? ''}
                            onChange={(event) =>
                              setAllocations((current) => ({
                                ...current,
                                [document.id]: event.target.value,
                              }))
                            }
                            inputMode="decimal"
                            placeholder="0.00"
                            disabled={busy}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Record payment'}
          </button>
        </form>
      </section>

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">History</p>
            <h2>Payments</h2>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Direction</th>
                <th>Party</th>
                <th className="amount">Amount</th>
                <th className="amount">Unallocated</th>
                <th>Method</th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-cell">
                    No payments yet.
                  </td>
                </tr>
              ) : (
                payments.map((payment) => {
                  const party = parties.find((item) => item.id === payment.partyId);

                  return (
                    <tr key={payment.id}>
                      <td className="mono">{payment.paidOn}</td>
                      <td>{payment.direction}</td>
                      <td>{party?.name ?? payment.partyId}</td>
                      <td className="amount mono">{payment.amount}</td>
                      <td className="amount mono">{payment.unallocatedAmount}</td>
                      <td>{payment.method}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
