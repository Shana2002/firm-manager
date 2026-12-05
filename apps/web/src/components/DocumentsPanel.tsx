import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Decimal } from 'decimal.js';
import { api } from '../lib/api';
import {
  documentStatusClass,
  documentStatusLabels,
  documentTypeLabels,
  formatDocumentNumber,
} from '../lib/billing-labels';
import type {
  Account,
  DocumentDetail,
  DocumentLine,
  DocumentSummary,
  DocumentType,
  Party,
  TaxCode,
} from '../lib/types';

interface DocumentsPanelProps {
  organizationId: string;
  direction: 'sales' | 'purchase';
}

interface LineDraft {
  description: string;
  quantity: string;
  unitPrice: string;
  accountId: string;
  taxCodeId: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function emptyLine(accountId = '', taxCodeId = ''): LineDraft {
  return { description: '', quantity: '1', unitPrice: '', accountId, taxCodeId };
}

function isNote(docType: DocumentType): boolean {
  return docType === 'sales_credit_note' || docType === 'purchase_debit_note';
}

export function DocumentsPanel({ organizationId, direction }: DocumentsPanelProps) {
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [taxCodes, setTaxCodes] = useState<TaxCode[]>([]);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [openTargets, setOpenTargets] = useState<DocumentSummary[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [docType, setDocType] = useState<DocumentType>(
    direction === 'sales' ? 'sales_invoice' : 'purchase_bill',
  );
  const [partyId, setPartyId] = useState('');
  const [issueDate, setIssueDate] = useState(today());
  const [dueDate, setDueDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  const [creditTargetId, setCreditTargetId] = useState('');
  const [creditAmount, setCreditAmount] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);

    try {
      const [documentList, partyList, accountList, taxList] = await Promise.all([
        api.get<DocumentSummary[]>(`/organizations/${organizationId}/documents`),
        api.get<Party[]>(`/organizations/${organizationId}/parties`),
        api.get<Account[]>(`/organizations/${organizationId}/accounts`),
        api.get<TaxCode[]>(`/organizations/${organizationId}/tax-codes`),
      ]);

      setDocuments(
        documentList.filter((document) =>
          direction === 'sales'
            ? document.docType === 'sales_invoice' || document.docType === 'sales_credit_note'
            : document.docType === 'purchase_bill' || document.docType === 'purchase_debit_note',
        ),
      );
      setParties(partyList);
      setAccounts(accountList);
      setTaxCodes(taxList);
      setPartyId((current) => current || partyList[0]?.id || '');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load documents');
    }
  }, [direction, organizationId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const partyKind = direction === 'sales' ? ['customer', 'both'] : ['vendor', 'both'];
  const availableParties = parties.filter(
    (party) => party.isActive && partyKind.includes(party.kind),
  );

  const lineAccounts = accounts.filter((account) => {
    if (!account.isActive || !account.isPostable) return false;
    if (['1100', '2010', '1300', '2100'].includes(account.code)) return false;

    return direction === 'sales'
      ? account.type === 'income'
      : account.type === 'expense' || account.type === 'asset';
  });

  const availableTaxCodes = taxCodes.filter((code) => code.isActive && code.kind === direction);

  function updateLine(index: number, patch: Partial<LineDraft>) {
    setLines((current) =>
      current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line)),
    );
  }

  function preview() {
    return lines.reduce(
      (totals, line) => {
        const net = new Decimal(line.quantity || '0')
          .times(line.unitPrice || '0')
          .toDecimalPlaces(2);
        const taxCode = taxCodes.find((code) => code.id === line.taxCodeId);
        const tax = taxCode
          ? net.times(new Decimal(taxCode.rate)).div(100).toDecimalPlaces(2)
          : new Decimal(0);

        return {
          subtotal: totals.subtotal.plus(net),
          tax: totals.tax.plus(tax),
          total: totals.total.plus(net).plus(tax),
        };
      },
      { subtotal: new Decimal(0), tax: new Decimal(0), total: new Decimal(0) },
    );
  }

  const totals = preview();

  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);

  const loadDetail = useCallback(async (documentId: string) => {
    const result = await api.get<DocumentDetail>(`/documents/${documentId}`);
    setDetail(result);
    setCreditAmount(result.outstandingAmount);
    setCreditTargetId('');
    return result;
  }, []);

  async function save(event: FormEvent<HTMLFormElement>, issue: boolean) {
    event.preventDefault();
    setBusy(issue ? 'issue' : 'save');
    setError(null);
    setNotice(null);
    let documentId: string | null = null;

    try {
      const created = await api.post<{ id: string }>(`/organizations/${organizationId}/documents`, {
        docType,
        partyId,
        issueDate,
        dueDate: isNote(docType) ? null : dueDate,
        notes: notes || null,
        lines: lines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          accountId: line.accountId,
          taxCodeId: line.taxCodeId || null,
        })),
      });
      documentId = created.id;

      if (issue) {
        await api.post(`/documents/${created.id}/issue`);
      }

      setNotice(issue ? 'Document issued.' : 'Draft saved.');
      setShowForm(false);
      setLines([emptyLine()]);
      setNotes('');
      await load();
      await openDetail(created.id);
    } catch (saveError) {
      if (documentId) {
        setShowForm(false);
        setSelectedDocumentId(documentId);
        await loadDetail(documentId).catch(() => undefined);
      }
      setError(saveError instanceof Error ? saveError.message : 'Could not save the document');
    } finally {
      setBusy(null);
    }
  }

  async function openDetail(documentId: string) {
    setSelectedDocumentId(documentId);
    setDetail(null);
    setError(null);

    try {
      const result = await loadDetail(documentId);
      if (isNote(result.docType)) {
        const targetType =
          result.docType === 'sales_credit_note' ? 'sales_invoice' : 'purchase_bill';
        const targets = await api.get<DocumentSummary[]>(
          `/organizations/${organizationId}/documents?docType=${targetType}&partyId=${result.partyId}&status=open`,
        );
        setOpenTargets(targets);
        setCreditTargetId(targets[0]?.id ?? '');
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load the document');
    }
  }

  async function issueDocument() {
    if (!selectedDocumentId) return;
    setBusy('issue');
    setError(null);
    try {
      await api.post(`/documents/${selectedDocumentId}/issue`);
      setNotice('Document issued.');
      await load();
      await openDetail(selectedDocumentId);
    } catch (issueError) {
      setError(issueError instanceof Error ? issueError.message : 'Could not issue');
    } finally {
      setBusy(null);
    }
  }

  async function voidDocument() {
    if (!selectedDocumentId) return;
    if (!window.confirm('Void this draft?')) return;
    setBusy('void');
    setError(null);
    try {
      await api.post(`/documents/${selectedDocumentId}/void`);
      setNotice('Draft voided.');
      await load();
      await openDetail(selectedDocumentId);
    } catch (voidError) {
      setError(voidError instanceof Error ? voidError.message : 'Could not void');
    } finally {
      setBusy(null);
    }
  }

  async function applyCredit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedDocumentId || !creditTargetId) return;
    setBusy('credit');
    setError(null);
    try {
      await api.post(`/documents/${selectedDocumentId}/credit-applications`, {
        targetDocumentId: creditTargetId,
        amount: creditAmount,
      });
      setNotice('Credit applied.');
      await load();
      await openDetail(selectedDocumentId);
    } catch (creditError) {
      setError(creditError instanceof Error ? creditError.message : 'Could not apply credit');
    } finally {
      setBusy(null);
    }
  }

  function lineName(line: DocumentLine): string {
    return line.description;
  }

  if (showForm) {
    return (
      <form className="stack" onSubmit={(event) => void save(event, true)}>
        <div className="card-heading">
          <div>
            <p className="eyebrow">New document</p>
            <h2>{documentTypeLabels[docType]}</h2>
          </div>
          <button type="button" className="button-ghost" onClick={() => setShowForm(false)}>
            Cancel
          </button>
        </div>
        {error ? <div className="notice notice-error">{error}</div> : null}
        <div className="form-grid three">
          <label className="field">
            <span>Document type</span>
            <select
              value={docType}
              onChange={(event) => setDocType(event.target.value as DocumentType)}
              disabled={busy !== null}
            >
              {direction === 'sales' ? (
                <>
                  <option value="sales_invoice">Sales invoice</option>
                  <option value="sales_credit_note">Credit note</option>
                </>
              ) : (
                <>
                  <option value="purchase_bill">Purchase bill</option>
                  <option value="purchase_debit_note">Debit note</option>
                </>
              )}
            </select>
          </label>
          <label className="field">
            <span>Party</span>
            <select
              value={partyId}
              onChange={(event) => setPartyId(event.target.value)}
              required
              disabled={busy !== null}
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
            <span>Issue date</span>
            <input
              type="date"
              value={issueDate}
              onChange={(event) => setIssueDate(event.target.value)}
              required
              disabled={busy !== null}
            />
          </label>
          {!isNote(docType) ? (
            <label className="field">
              <span>Due date</span>
              <input
                type="date"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
                required
                disabled={busy !== null}
              />
            </label>
          ) : null}
          <label className="field">
            <span>Notes</span>
            <input
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              disabled={busy !== null}
            />
          </label>
        </div>

        <section className="card">
          <div className="card-heading">
            <h3>Lines</h3>
            <button
              type="button"
              className="button-small"
              onClick={() =>
                setLines((current) => [
                  ...current,
                  emptyLine(lineAccounts[0]?.id ?? '', availableTaxCodes[0]?.id ?? ''),
                ])
              }
              disabled={busy !== null}
            >
              Add line
            </button>
          </div>
          {lines.map((line, index) => (
            <div className="line-row billing-line-row" key={index}>
              <input
                value={line.description}
                onChange={(event) => updateLine(index, { description: event.target.value })}
                placeholder="Description"
                required
                disabled={busy !== null}
              />
              <input
                value={line.quantity}
                onChange={(event) => updateLine(index, { quantity: event.target.value })}
                inputMode="decimal"
                placeholder="Qty"
                required
                disabled={busy !== null}
              />
              <input
                value={line.unitPrice}
                onChange={(event) => updateLine(index, { unitPrice: event.target.value })}
                inputMode="decimal"
                placeholder="Unit price"
                required
                disabled={busy !== null}
              />
              <select
                value={line.accountId}
                onChange={(event) => updateLine(index, { accountId: event.target.value })}
                required
                disabled={busy !== null}
              >
                <option value="">Account</option>
                {lineAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.code} · {account.name}
                  </option>
                ))}
              </select>
              <select
                value={line.taxCodeId}
                onChange={(event) => updateLine(index, { taxCodeId: event.target.value })}
                disabled={busy !== null}
              >
                <option value="">No tax</option>
                {availableTaxCodes.map((code) => (
                  <option key={code.id} value={code.id}>
                    {code.code} · {code.rate}%
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="button-icon"
                onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                disabled={busy !== null || lines.length === 1}
              >
                ×
              </button>
            </div>
          ))}
          <div className="detail-grid">
            <div>
              <dt>Net</dt>
              <dd className="mono">{totals.subtotal.toFixed(2)}</dd>
            </div>
            <div>
              <dt>Tax</dt>
              <dd className="mono">{totals.tax.toFixed(2)}</dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd className="mono">{totals.total.toFixed(2)}</dd>
            </div>
          </div>
        </section>

        <div className="inline-actions">
          <button
            type="button"
            className="button-ghost"
            onClick={(event) => void save(event as unknown as FormEvent<HTMLFormElement>, false)}
            disabled={busy !== null}
          >
            Save draft
          </button>
          <button type="submit" className="button-primary" disabled={busy !== null}>
            {busy === 'issue' ? 'Issuing…' : 'Save and issue'}
          </button>
        </div>
      </form>
    );
  }

  if (selectedDocumentId) {
    return (
      <div className="stack">
        <button
          type="button"
          className="button-ghost"
          onClick={() => {
            setSelectedDocumentId(null);
            setDetail(null);
          }}
        >
          ← Back
        </button>
        {error ? <div className="notice notice-error">{error}</div> : null}
        {notice ? <div className="notice notice-ok">{notice}</div> : null}
        {!detail ? (
          <div className="loading-card">Loading document…</div>
        ) : (
          <>
            <section className="card">
              <div className="card-heading">
                <div>
                  <p className="eyebrow">
                    {documentTypeLabels[detail.docType]} ·{' '}
                    {formatDocumentNumber(detail.docType, detail.number, detail.issueDate)}
                  </p>
                  <h2>{detail.partyName ?? 'Party'}</h2>
                  <p className="muted">
                    Issued {detail.issueDate}
                    {detail.dueDate ? ` · due ${detail.dueDate}` : ''}
                  </p>
                </div>
                <span className={documentStatusClass(detail.status)}>
                  {documentStatusLabels[detail.status]}
                </span>
              </div>
              <div className="detail-grid">
                <div>
                  <dt>Net</dt>
                  <dd className="mono">{detail.subtotal}</dd>
                </div>
                <div>
                  <dt>Tax</dt>
                  <dd className="mono">{detail.taxTotal}</dd>
                </div>
                <div>
                  <dt>Total</dt>
                  <dd className="mono">{detail.total}</dd>
                </div>
                <div>
                  <dt>Outstanding</dt>
                  <dd className="mono">{detail.outstandingAmount}</dd>
                </div>
                <div>
                  <dt>Paid</dt>
                  <dd className="mono">{detail.amountPaid}</dd>
                </div>
                <div>
                  <dt>Credited</dt>
                  <dd className="mono">{detail.amountCredited}</dd>
                </div>
                <div>
                  <dt>Applied</dt>
                  <dd className="mono">{detail.amountApplied}</dd>
                </div>
              </div>
              {detail.journalEntryId ? (
                <p className="hint mono">Journal entry: {detail.journalEntryId}</p>
              ) : null}
              <div className="table-wrap tight">
                <table>
                  <thead>
                    <tr>
                      <th>Line</th>
                      <th className="amount">Qty</th>
                      <th className="amount">Unit</th>
                      <th className="amount">Net</th>
                      <th className="amount">Tax</th>
                      <th className="amount">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.lines.map((line) => (
                      <tr key={line.id}>
                        <td>{lineName(line)}</td>
                        <td className="amount mono">{line.quantity}</td>
                        <td className="amount mono">{line.unitPrice}</td>
                        <td className="amount mono">{line.netAmount}</td>
                        <td className="amount mono">{line.taxAmount}</td>
                        <td className="amount mono">{line.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="inline-actions">
                {detail.status === 'draft' ? (
                  <>
                    <button
                      type="button"
                      className="button-primary"
                      onClick={() => void issueDocument()}
                      disabled={busy !== null}
                    >
                      Issue
                    </button>
                    <button
                      type="button"
                      className="button-ghost"
                      onClick={() => void voidDocument()}
                      disabled={busy !== null}
                    >
                      Void
                    </button>
                  </>
                ) : null}
              </div>
            </section>

            {isNote(detail.docType) && detail.status !== 'void' ? (
              <section className="card">
                <h3>Apply this credit</h3>
                <form className="form-grid three" onSubmit={(event) => void applyCredit(event)}>
                  <label className="field">
                    <span>Invoice / bill</span>
                    <select
                      value={creditTargetId}
                      onChange={(event) => setCreditTargetId(event.target.value)}
                      required
                      disabled={busy !== null}
                    >
                      <option value="">Select an open document</option>
                      {openTargets.map((target) => (
                        <option key={target.id} value={target.id}>
                          {formatDocumentNumber(target.docType, target.number, target.issueDate)} ·{' '}
                          {target.outstandingAmount}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Amount</span>
                    <input
                      value={creditAmount}
                      onChange={(event) => setCreditAmount(event.target.value)}
                      inputMode="decimal"
                      required
                      disabled={busy !== null}
                    />
                  </label>
                  <button type="submit" className="button-primary" disabled={busy !== null}>
                    {busy === 'credit' ? 'Applying…' : 'Apply credit'}
                  </button>
                </form>
              </section>
            ) : null}
          </>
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
            <p className="eyebrow">{direction === 'sales' ? 'Receivables' : 'Payables'}</p>
            <h2>{direction === 'sales' ? 'Invoices' : 'Bills'}</h2>
          </div>
          <button
            type="button"
            className="button-primary"
            onClick={() => {
              setDocType(direction === 'sales' ? 'sales_invoice' : 'purchase_bill');
              setShowForm(true);
            }}
          >
            New {direction === 'sales' ? 'invoice' : 'bill'}
          </button>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Number</th>
                <th>Party</th>
                <th>Issued</th>
                <th>Due</th>
                <th className="amount">Total</th>
                <th className="amount">Outstanding</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {documents.length === 0 ? (
                <tr>
                  <td colSpan={8} className="empty-cell">
                    No documents yet.
                  </td>
                </tr>
              ) : (
                documents.map((document) => (
                  <tr key={document.id}>
                    <td className="mono">
                      {formatDocumentNumber(document.docType, document.number, document.issueDate)}
                    </td>
                    <td>{document.partyName ?? '—'}</td>
                    <td className="mono">{document.issueDate}</td>
                    <td className="mono">{document.dueDate ?? '—'}</td>
                    <td className="amount mono">{document.total}</td>
                    <td className="amount mono">{document.outstandingAmount}</td>
                    <td>
                      <span className={documentStatusClass(document.status)}>
                        {documentStatusLabels[document.status]}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="button-small"
                        onClick={() => void openDetail(document.id)}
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
