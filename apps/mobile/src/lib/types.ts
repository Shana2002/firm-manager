import type {
  CollectionKind,
  CollectionLedgerOption,
  CollectionPaymentAccount,
  CollectionSettlement,
  CollectionStatus,
  CollectionTransactionDetail,
  CollectionTransactionSummary,
  MembershipRole,
} from '@firmmanger/shared';

export type {
  CollectionKind,
  CollectionLedgerOption,
  CollectionPaymentAccount,
  CollectionSettlement,
  CollectionStatus,
  CollectionTransactionDetail,
  CollectionTransactionSummary,
  MembershipRole,
};

export interface Organization {
  id: string;
  firmId: string;
  firmName: string;
  name: string;
  currency: string;
  status: string;
  role: MembershipRole;
}
