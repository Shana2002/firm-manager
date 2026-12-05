import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { uploadAttachment } from '../lib/attachments';
import { kindLabels, settlementLabels } from '../lib/collection-labels';
import type {
  CollectionKind,
  CollectionLedgerOption,
  CollectionPaymentAccount,
  CollectionSettlement,
  CollectionTransactionDetail,
  Organization,
} from '../lib/types';

interface SubmissionFormProps {
  organization: Organization;
  existing?: CollectionTransactionDetail;
  onSaved: () => void;
  onCancel?: () => void;
}

interface CollectionOptions {
  ledgers: CollectionLedgerOption[];
  paymentAccounts: CollectionPaymentAccount[];
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function settlementOptions(kind: CollectionKind): CollectionSettlement[] {
  return kind === 'expense' ? ['unpaid', 'paid_company', 'paid_owner'] : ['unpaid', 'received'];
}

export function SubmissionForm({ organization, existing, onSaved, onCancel }: SubmissionFormProps) {
  const [options, setOptions] = useState<CollectionOptions>({
    ledgers: [],
    paymentAccounts: [],
  });
  const [kind, setKind] = useState<CollectionKind>(existing?.kind ?? 'expense');
  const [billingDate, setBillingDate] = useState(existing?.billingDate ?? today());
  const [description, setDescription] = useState(existing?.description ?? '');
  const [amount, setAmount] = useState(existing?.amount ?? '');
  const [suggestedLedgerId, setSuggestedLedgerId] = useState(existing?.suggestedLedgerId ?? '');
  const [settlement, setSettlement] = useState<CollectionSettlement>(
    existing?.settlement ?? 'unpaid',
  );
  const [paymentAccountId, setPaymentAccountId] = useState(existing?.paymentAccountId ?? '');
  const [partyName, setPartyName] = useState(existing?.partyName ?? '');
  const [files, setFiles] = useState<File[]>([]);
  const [draftId, setDraftId] = useState<string | null>(existing?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    api
      .get<CollectionOptions>(`/organizations/${organization.id}/collection-options`)
      .then((result) => {
        if (!cancelled) {
          setOptions(result);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error ? loadError.message : 'Could not load ledger options',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [organization.id]);

  const availableLedgers = options.ledgers.filter((ledger) => ledger.type === kind);
  const needsPaymentAccount = settlement === 'paid_company' || settlement === 'received';

  function changeKind(nextKind: CollectionKind) {
    setKind(nextKind);
    setSuggestedLedgerId('');
    setSettlement('unpaid');
    setPaymentAccountId('');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      let transactionId = draftId;

      const payload = {
        kind,
        billingDate,
        description,
        amount,
        suggestedLedgerId: suggestedLedgerId || null,
        settlement,
        paymentAccountId: needsPaymentAccount ? paymentAccountId : null,
        partyName: partyName || null,
      };

      if (transactionId) {
        await api.post(`/transactions/${transactionId}`, payload);
      } else {
        const created = await api.post<{ id: string }>(
          `/organizations/${organization.id}/transactions`,
          { ...payload, submit: false },
        );
        transactionId = created.id;
        setDraftId(transactionId);
      }

      for (const file of files) {
        const uploaded = await uploadAttachment(
          organization.firmId,
          organization.id,
          transactionId,
          file,
        );
        await api.post(`/transactions/${transactionId}/attachments`, uploaded);
      }

      await api.post(`/transactions/${transactionId}/submit`);
      setFiles([]);
      onSaved();
    } catch (submitError) {
      setError(
        submitError instanceof Error ? submitError.message : 'Could not submit the transaction',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={(event) => void handleSubmit(event)}>
      {error ? <div className="notice notice-error">{error}</div> : null}

      <div className="form-grid three">
        <label className="field">
          <span>Type</span>
          <select
            value={kind}
            onChange={(event) => changeKind(event.target.value as CollectionKind)}
            disabled={busy}
          >
            {(['expense', 'income'] as const).map((value) => (
              <option key={value} value={value}>
                {kindLabels[value]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Amount ({organization.currency})</span>
          <input
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            inputMode="decimal"
            placeholder="0.00"
            required
            disabled={busy}
          />
        </label>
        <label className="field">
          <span>Billing date</span>
          <input
            type="date"
            value={billingDate}
            onChange={(event) => setBillingDate(event.target.value)}
            required
            disabled={busy}
          />
        </label>
      </div>

      <label className="field">
        <span>Description</span>
        <input
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="What was this for?"
          required
          disabled={busy}
        />
      </label>

      <div className="form-grid two">
        <label className="field">
          <span>Suggested ledger</span>
          <select
            value={suggestedLedgerId}
            onChange={(event) => setSuggestedLedgerId(event.target.value)}
            disabled={busy}
          >
            <option value="">Other / not sure</option>
            {availableLedgers.map((ledger) => (
              <option key={ledger.id} value={ledger.id}>
                {ledger.code} · {ledger.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Payment status</span>
          <select
            value={settlement}
            onChange={(event) => {
              const next = event.target.value as CollectionSettlement;
              setSettlement(next);
              if (next !== 'paid_company' && next !== 'received') {
                setPaymentAccountId('');
              }
            }}
            disabled={busy}
          >
            {settlementOptions(kind).map((value) => (
              <option key={value} value={value}>
                {settlementLabels[value]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {needsPaymentAccount ? (
        <label className="field">
          <span>Payment account</span>
          <select
            value={paymentAccountId}
            onChange={(event) => setPaymentAccountId(event.target.value)}
            required
            disabled={busy}
          >
            <option value="">Select an account</option>
            {options.paymentAccounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name} · {account.kind}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <label className="field">
        <span>Vendor / customer (optional)</span>
        <input
          value={partyName}
          onChange={(event) => setPartyName(event.target.value)}
          disabled={busy}
        />
      </label>

      <label className="field">
        <span>Receipt images</span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
          disabled={busy}
        />
      </label>
      {files.length > 0 ? (
        <p className="hint">{files.map((file) => file.name).join(', ')}</p>
      ) : null}

      <div className="inline-actions">
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Submitting…' : 'Submit for review'}
        </button>
        {onCancel ? (
          <button type="button" className="button-ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
