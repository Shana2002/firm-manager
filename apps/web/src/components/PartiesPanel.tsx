import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { partyKindLabels } from '../lib/billing-labels';
import type { Account, Party, PartyKind, TaxCode, TaxCodeKind } from '../lib/types';

interface PartiesPanelProps {
  organizationId: string;
}

export function PartiesPanel({ organizationId }: PartiesPanelProps) {
  const [parties, setParties] = useState<Party[]>([]);
  const [taxCodes, setTaxCodes] = useState<TaxCode[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [partyKind, setPartyKind] = useState<PartyKind>('customer');
  const [partyName, setPartyName] = useState('');
  const [partyEmail, setPartyEmail] = useState('');
  const [partyPhone, setPartyPhone] = useState('');
  const [partyTaxId, setPartyTaxId] = useState('');
  const [partyAddress, setPartyAddress] = useState('');
  const [taxCode, setTaxCode] = useState('');
  const [taxName, setTaxName] = useState('');
  const [taxKind, setTaxKind] = useState<TaxCodeKind>('sales');
  const [taxRate, setTaxRate] = useState('0.00');
  const [taxAccountId, setTaxAccountId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);

    try {
      const [partyList, taxList, accountList] = await Promise.all([
        api.get<Party[]>(`/organizations/${organizationId}/parties`),
        api.get<TaxCode[]>(`/organizations/${organizationId}/tax-codes`),
        api.get<Account[]>(`/organizations/${organizationId}/accounts`),
      ]);

      setParties(partyList);
      setTaxCodes(taxList);
      setAccounts(accountList);
      setTaxAccountId((current) => {
        if (taxList.some((code) => code.accountId === current)) {
          return current;
        }

        const expectedType = taxKind === 'sales' ? 'liability' : 'asset';
        return (
          accountList.find((account) => account.type === expectedType && account.isPostable)?.id ??
          ''
        );
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load parties');
    }
  }, [organizationId, taxKind]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function createParty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      await api.post(`/organizations/${organizationId}/parties`, {
        kind: partyKind,
        name: partyName,
        email: partyEmail || null,
        phone: partyPhone || null,
        taxId: partyTaxId || null,
        billingAddress: partyAddress || null,
      });
      setNotice('Party created.');
      setPartyName('');
      setPartyEmail('');
      setPartyPhone('');
      setPartyTaxId('');
      setPartyAddress('');
      await load();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Could not create party');
    } finally {
      setBusy(false);
    }
  }

  async function createTaxCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      await api.post(`/organizations/${organizationId}/tax-codes`, {
        code: taxCode,
        name: taxName,
        kind: taxKind,
        rate: taxRate,
        accountId: taxAccountId,
      });
      setNotice('Tax code created.');
      setTaxCode('');
      setTaxName('');
      await load();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Could not create tax code');
    } finally {
      setBusy(false);
    }
  }

  const taxAccounts = accounts.filter((account) => {
    if (!account.isActive || !account.isPostable) {
      return false;
    }

    return account.type === (taxKind === 'sales' ? 'liability' : 'asset');
  });

  return (
    <div className="stack">
      {error ? <div className="notice notice-error">{error}</div> : null}
      {notice ? <div className="notice notice-ok">{notice}</div> : null}

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Customers and vendors</p>
            <h2>Parties</h2>
          </div>
        </div>
        <form className="form-grid three" onSubmit={(event) => void createParty(event)}>
          <label className="field">
            <span>Kind</span>
            <select
              value={partyKind}
              onChange={(event) => setPartyKind(event.target.value as PartyKind)}
              disabled={busy}
            >
              {(['customer', 'vendor', 'both'] as const).map((kind) => (
                <option key={kind} value={kind}>
                  {partyKindLabels[kind]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Name</span>
            <input
              value={partyName}
              onChange={(event) => setPartyName(event.target.value)}
              required
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              value={partyEmail}
              onChange={(event) => setPartyEmail(event.target.value)}
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>Phone</span>
            <input
              value={partyPhone}
              onChange={(event) => setPartyPhone(event.target.value)}
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>Tax ID</span>
            <input
              value={partyTaxId}
              onChange={(event) => setPartyTaxId(event.target.value)}
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>Billing address</span>
            <input
              value={partyAddress}
              onChange={(event) => setPartyAddress(event.target.value)}
              disabled={busy}
            />
          </label>
          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Add party'}
          </button>
        </form>

        <div className="table-wrap tight">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Kind</th>
                <th>Email</th>
                <th>Tax ID</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {parties.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty-cell">
                    No parties yet.
                  </td>
                </tr>
              ) : (
                parties.map((party) => (
                  <tr key={party.id}>
                    <td>{party.name}</td>
                    <td>{partyKindLabels[party.kind]}</td>
                    <td>{party.email ?? '—'}</td>
                    <td>{party.taxId ?? '—'}</td>
                    <td>
                      <span className={party.isActive ? 'status-open' : 'status-closed'}>
                        {party.isActive ? 'Active' : 'Archived'}
                      </span>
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
            <p className="eyebrow">Tax configuration</p>
            <h2>Tax codes</h2>
          </div>
        </div>
        <form className="form-grid three" onSubmit={(event) => void createTaxCode(event)}>
          <label className="field">
            <span>Code</span>
            <input
              value={taxCode}
              onChange={(event) => setTaxCode(event.target.value)}
              required
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>Name</span>
            <input
              value={taxName}
              onChange={(event) => setTaxName(event.target.value)}
              required
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>Direction</span>
            <select
              value={taxKind}
              onChange={(event) => setTaxKind(event.target.value as TaxCodeKind)}
              disabled={busy}
            >
              <option value="sales">Sales</option>
              <option value="purchase">Purchase</option>
            </select>
          </label>
          <label className="field">
            <span>Rate %</span>
            <input
              value={taxRate}
              onChange={(event) => setTaxRate(event.target.value)}
              inputMode="decimal"
              required
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>Tax account</span>
            <select
              value={taxAccountId}
              onChange={(event) => setTaxAccountId(event.target.value)}
              required
              disabled={busy}
            >
              <option value="">Select an account</option>
              {taxAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.code} · {account.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Add tax code'}
          </button>
        </form>

        <div className="table-wrap tight">
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Direction</th>
                <th className="amount">Rate</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {taxCodes.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty-cell">
                    No tax codes yet.
                  </td>
                </tr>
              ) : (
                taxCodes.map((code) => (
                  <tr key={code.id}>
                    <td className="mono">{code.code}</td>
                    <td>{code.name}</td>
                    <td>{code.kind}</td>
                    <td className="amount mono">{code.rate}</td>
                    <td>
                      <span className={code.isActive ? 'status-open' : 'status-closed'}>
                        {code.isActive ? 'Active' : 'Archived'}
                      </span>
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
