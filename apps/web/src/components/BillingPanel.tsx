import { useState } from 'react';
import type { Organization } from '../lib/types';
import { AgeingPanel } from './AgeingPanel';
import { DocumentsPanel } from './DocumentsPanel';
import { PartiesPanel } from './PartiesPanel';
import { PaymentsPanel } from './PaymentsPanel';

interface BillingPanelProps {
  organization: Organization;
}

type BillingTab = 'parties' | 'invoices' | 'bills' | 'payments' | 'ageing';

const tabs: Array<{ key: BillingTab; label: string }> = [
  { key: 'parties', label: 'Parties' },
  { key: 'invoices', label: 'Invoices' },
  { key: 'bills', label: 'Bills' },
  { key: 'payments', label: 'Payments' },
  { key: 'ageing', label: 'Ageing' },
];

export function BillingPanel({ organization }: BillingPanelProps) {
  const [tab, setTab] = useState<BillingTab>('invoices');

  return (
    <div className="stack">
      <div className="tabs" role="tablist" aria-label="Billing sections">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className={tab === item.key ? 'tab tab-active' : 'tab'}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'parties' ? <PartiesPanel organizationId={organization.id} /> : null}
      {tab === 'invoices' ? (
        <DocumentsPanel organizationId={organization.id} direction="sales" />
      ) : null}
      {tab === 'bills' ? (
        <DocumentsPanel organizationId={organization.id} direction="purchase" />
      ) : null}
      {tab === 'payments' ? <PaymentsPanel organizationId={organization.id} /> : null}
      {tab === 'ageing' ? <AgeingPanel organizationId={organization.id} /> : null}
    </div>
  );
}
