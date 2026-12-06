import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type {
  ApiKeyMetadata,
  ApiScope,
  MembershipRole,
  WebhookDeliveryLog,
  WebhookEndpointMetadata,
} from '../lib/types';
import { api } from '../lib/api';

interface DevelopersPanelProps {
  organizationId: string;
  role: MembershipRole;
}

interface CreatedApiKey {
  id: string;
  key: string;
}

interface CreatedWebhook {
  id: string;
  secret: string;
}

const allScopes: Array<{ value: ApiScope; label: string }> = [
  { value: 'invoices:read', label: 'Read invoices' },
  { value: 'invoices:write', label: 'Create invoices' },
  { value: 'reports:read', label: 'Read reports' },
];

function formatDate(value: string | null): string {
  if (!value) {
    return '—';
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function DevelopersPanel({ organizationId, role }: DevelopersPanelProps) {
  const [keys, setKeys] = useState<ApiKeyMetadata[]>([]);
  const [endpoints, setEndpoints] = useState<WebhookEndpointMetadata[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryLog[]>([]);
  const [keyName, setKeyName] = useState('');
  const [keyScopes, setKeyScopes] = useState<ApiScope[]>(['invoices:read']);
  const [keyExpiry, setKeyExpiry] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookDescription, setWebhookDescription] = useState('');
  const [createdKey, setCreatedKey] = useState('');
  const [createdSecret, setCreatedSecret] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canWriteInvoices = role === 'firm_owner';

  const load = useCallback(async () => {
    setBusy('load');
    setError(null);

    try {
      const [nextKeys, nextEndpoints, nextDeliveries] = await Promise.all([
        api.get<ApiKeyMetadata[]>(`/organizations/${organizationId}/api-keys`),
        api.get<WebhookEndpointMetadata[]>(`/organizations/${organizationId}/webhooks`),
        api.get<WebhookDeliveryLog[]>(`/organizations/${organizationId}/webhooks/deliveries`),
      ]);
      setKeys(nextKeys);
      setEndpoints(nextEndpoints);
      setDeliveries(nextDeliveries);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : 'Could not load developer settings',
      );
    } finally {
      setBusy(null);
    }
  }, [organizationId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  function toggleScope(scope: ApiScope) {
    setKeyScopes((current) =>
      current.includes(scope) ? current.filter((value) => value !== scope) : [...current, scope],
    );
  }

  async function handleCreateKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('key');
    setError(null);
    setNotice(null);
    setCreatedKey('');

    try {
      const created = await api.post<CreatedApiKey>(`/organizations/${organizationId}/api-keys`, {
        name: keyName.trim(),
        scopes: keyScopes,
        ...(keyExpiry ? { expiresAt: new Date(`${keyExpiry}T00:00:00Z`).toISOString() } : {}),
      });
      setCreatedKey(created.key);
      setKeyName('');
      setNotice('API key created. Copy it now — it will not be shown again.');
      await load();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Could not create API key');
    } finally {
      setBusy(null);
    }
  }

  async function handleRevokeKey(key: ApiKeyMetadata) {
    if (!window.confirm(`Revoke "${key.name}"? Applications using it will stop working.`)) {
      return;
    }

    setBusy(key.id);
    setError(null);
    setNotice(null);

    try {
      await api.post(`/api-keys/${key.id}/revoke`);
      setNotice('API key revoked.');
      await load();
    } catch (revokeError) {
      setError(revokeError instanceof Error ? revokeError.message : 'Could not revoke API key');
    } finally {
      setBusy(null);
    }
  }

  async function handleCreateWebhook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('webhook');
    setError(null);
    setNotice(null);
    setCreatedSecret('');

    try {
      const created = await api.post<CreatedWebhook>(`/organizations/${organizationId}/webhooks`, {
        url: webhookUrl.trim(),
        ...(webhookDescription.trim() ? { description: webhookDescription.trim() } : {}),
      });
      setCreatedSecret(created.secret);
      setWebhookUrl('');
      setWebhookDescription('');
      setNotice('Webhook endpoint created. Copy the signing secret now.');
      await load();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Could not create webhook');
    } finally {
      setBusy(null);
    }
  }

  async function handleToggle(endpoint: WebhookEndpointMetadata) {
    setBusy(endpoint.id);
    setError(null);
    setNotice(null);

    try {
      await api.post(`/webhooks/${endpoint.id}/toggle`, { isActive: !endpoint.isActive });
      setNotice(endpoint.isActive ? 'Webhook disabled.' : 'Webhook enabled.');
      await load();
    } catch (toggleError) {
      setError(toggleError instanceof Error ? toggleError.message : 'Could not update webhook');
    } finally {
      setBusy(null);
    }
  }

  async function handleTest(endpoint: WebhookEndpointMetadata) {
    setBusy(`test-${endpoint.id}`);
    setError(null);
    setNotice(null);

    try {
      const result = await api.post<{
        status: string;
        responseStatus: number | null;
        error: string | null;
      }>(`/webhooks/${endpoint.id}/test`);
      setNotice(
        result.status === 'delivered'
          ? `Test delivered${result.responseStatus ? ` (HTTP ${result.responseStatus})` : ''}.`
          : `Test failed: ${result.error ?? 'unknown error'}`,
      );
      await load();
    } catch (testError) {
      setError(testError instanceof Error ? testError.message : 'Could not send test webhook');
    } finally {
      setBusy(null);
    }
  }

  async function handleCopy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice('Copied to clipboard.');
    } catch {
      setNotice('Copy the value manually from the field above.');
    }
  }

  return (
    <div className="stack">
      {error ? <div className="notice notice-error">{error}</div> : null}
      {notice ? <div className="notice notice-ok">{notice}</div> : null}

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Public API</p>
            <h2>API keys</h2>
          </div>
          <span className="badge">{keys.length} keys</span>
        </div>

        {createdKey ? (
          <div className="notice notice-ok">
            <strong>New API key</strong>
            <div className="field">
              <input className="mono" readOnly value={createdKey} />
            </div>
            <button
              type="button"
              className="button-secondary"
              onClick={() => void handleCopy(createdKey)}
            >
              Copy key
            </button>
          </div>
        ) : null}

        <form className="stack" onSubmit={handleCreateKey}>
          <div className="form-grid two">
            <label className="field">
              <span>Name</span>
              <input
                value={keyName}
                onChange={(event) => setKeyName(event.target.value)}
                maxLength={100}
                required
              />
            </label>
            <label className="field">
              <span>Expires (optional)</span>
              <input
                type="date"
                value={keyExpiry}
                onChange={(event) => setKeyExpiry(event.target.value)}
              />
            </label>
          </div>
          <fieldset className="field">
            <legend>Scopes</legend>
            <div className="scope-grid">
              {allScopes.map((scope) => (
                <label key={scope.value} className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={keyScopes.includes(scope.value)}
                    disabled={scope.value === 'invoices:write' && !canWriteInvoices}
                    onChange={() => toggleScope(scope.value)}
                  />
                  <span>{scope.label}</span>
                  <code>{scope.value}</code>
                </label>
              ))}
            </div>
          </fieldset>
          <button
            type="submit"
            className="button-primary"
            disabled={busy !== null || keyScopes.length === 0}
          >
            {busy === 'key' ? 'Creating…' : 'Create API key'}
          </button>
        </form>

        {keys.length === 0 ? (
          <div className="empty-state">No API keys yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Prefix</th>
                  <th>Scopes</th>
                  <th>Last used</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {keys.map((key) => (
                  <tr key={key.id}>
                    <td>{key.name}</td>
                    <td className="mono">{key.keyPrefix}</td>
                    <td>{key.scopes.join(', ')}</td>
                    <td>{formatDate(key.lastUsedAt)}</td>
                    <td>
                      <span className={key.revokedAt ? 'chip chip-muted' : 'chip chip-ok'}>
                        {key.revokedAt ? 'revoked' : 'active'}
                      </span>
                    </td>
                    <td>
                      {key.revokedAt ? null : (
                        <button
                          type="button"
                          className="button-secondary"
                          disabled={busy !== null}
                          onClick={() => void handleRevokeKey(key)}
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Outbound events</p>
            <h2>Webhooks</h2>
          </div>
          <span className="badge">{endpoints.length} endpoints</span>
        </div>

        {createdSecret ? (
          <div className="notice notice-ok">
            <strong>New webhook signing secret</strong>
            <div className="field">
              <input className="mono" readOnly value={createdSecret} />
            </div>
            <button
              type="button"
              className="button-secondary"
              onClick={() => void handleCopy(createdSecret)}
            >
              Copy secret
            </button>
          </div>
        ) : null}

        <form className="stack" onSubmit={handleCreateWebhook}>
          <div className="form-grid two">
            <label className="field">
              <span>Endpoint URL</span>
              <input
                type="url"
                value={webhookUrl}
                onChange={(event) => setWebhookUrl(event.target.value)}
                placeholder="https://example.com/webhooks/firm-manager"
                required
              />
            </label>
            <label className="field">
              <span>Description (optional)</span>
              <input
                value={webhookDescription}
                onChange={(event) => setWebhookDescription(event.target.value)}
                maxLength={500}
              />
            </label>
          </div>
          <button type="submit" className="button-primary" disabled={busy !== null}>
            {busy === 'webhook' ? 'Creating…' : 'Add webhook'}
          </button>
        </form>

        {endpoints.length === 0 ? (
          <div className="empty-state">No webhook endpoints yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>URL</th>
                  <th>Description</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {endpoints.map((endpoint) => (
                  <tr key={endpoint.id}>
                    <td className="mono">{endpoint.url}</td>
                    <td>{endpoint.description ?? '—'}</td>
                    <td>
                      <span className={endpoint.isActive ? 'chip chip-ok' : 'chip chip-muted'}>
                        {endpoint.isActive ? 'active' : 'disabled'}
                      </span>
                    </td>
                    <td className="row-actions">
                      <button
                        type="button"
                        className="button-secondary"
                        disabled={busy !== null}
                        onClick={() => void handleToggle(endpoint)}
                      >
                        {endpoint.isActive ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        className="button-secondary"
                        disabled={busy !== null || !endpoint.isActive}
                        onClick={() => void handleTest(endpoint)}
                      >
                        {busy === `test-${endpoint.id}` ? 'Sending…' : 'Test'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">Delivery log</p>
            <h2>Recent webhook attempts</h2>
          </div>
          <span className="badge">{deliveries.length}</span>
        </div>
        {deliveries.length === 0 ? (
          <div className="empty-state">No webhook deliveries yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Status</th>
                  <th>Attempts</th>
                  <th>Response</th>
                  <th>Last error</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {deliveries.map((delivery) => (
                  <tr key={delivery.id}>
                    <td className="mono">{delivery.eventType}</td>
                    <td>
                      <span
                        className={
                          delivery.status === 'delivered'
                            ? 'chip chip-ok'
                            : delivery.status === 'failed'
                              ? 'chip chip-error'
                              : 'chip chip-muted'
                        }
                      >
                        {delivery.status}
                      </span>
                    </td>
                    <td>{delivery.attempts}</td>
                    <td>{delivery.responseStatus ?? '—'}</td>
                    <td className="small">{delivery.lastError ?? '—'}</td>
                    <td>{formatDate(delivery.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
