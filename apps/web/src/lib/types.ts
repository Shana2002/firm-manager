import type {
  AgeingReport,
  AgeingRow,
  BalanceSheetReport,
  CashFlowReport,
  ExpenseCategoryRow,
  FirmDashboardReport,
  LedgerStatementRow,
  OrganizationDashboard,
  PartyStatementRow,
  ProfitAndLossReport,
  CreditApplication,
  DocumentDetail,
  DocumentLine,
  DocumentPayment,
  DocumentStatus,
  DocumentSummary,
  DocumentType,
  Party,
  PartyKind,
  PartyPayment,
  PartyPaymentAllocation,
  PaymentDirection,
  ApiKeyMetadata,
  ApiScope,
  BankAccount,
  BankColumnMapping,
  BankMatch,
  BankMatchCandidate,
  BankReconciliationReport,
  BankStatement,
  BankStatementDetail,
  BankStatementLine,
  BankStatementPreview,
  WebhookDeliveryLog,
  WebhookEndpointMetadata,
  TaxCode,
  TaxCodeKind,
  CollectionAttachment,
  CollectionComment,
  CollectionKind,
  CollectionLedgerOption,
  CollectionPayment,
  CollectionPaymentAccount,
  CollectionSettlement,
  CollectionStatus,
  CollectionTransactionDetail,
  CollectionTransactionSummary,
  JournalLineDraft,
  MembershipRole,
  PostedVoucher,
  VoucherType,
} from '@firmmanger/shared';

export type {
  AgeingReport,
  AgeingRow,
  BalanceSheetReport,
  CashFlowReport,
  ExpenseCategoryRow,
  FirmDashboardReport,
  LedgerStatementRow,
  OrganizationDashboard,
  PartyStatementRow,
  ProfitAndLossReport,
  CreditApplication,
  DocumentDetail,
  DocumentLine,
  DocumentPayment,
  DocumentStatus,
  DocumentSummary,
  DocumentType,
  Party,
  PartyKind,
  PartyPayment,
  PartyPaymentAllocation,
  PaymentDirection,
  ApiKeyMetadata,
  ApiScope,
  BankAccount,
  BankColumnMapping,
  BankMatch,
  BankMatchCandidate,
  BankReconciliationReport,
  BankStatement,
  BankStatementDetail,
  BankStatementLine,
  BankStatementPreview,
  WebhookDeliveryLog,
  WebhookEndpointMetadata,
  TaxCode,
  TaxCodeKind,
  CollectionAttachment,
  CollectionComment,
  CollectionKind,
  CollectionLedgerOption,
  CollectionPayment,
  CollectionPaymentAccount,
  CollectionSettlement,
  CollectionStatus,
  CollectionTransactionDetail,
  CollectionTransactionSummary,
  JournalLineDraft,
  MembershipRole,
  PostedVoucher,
  VoucherType,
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

export interface Invitation {
  id: string;
  email: string;
  role: MembershipRole;
  expiresAt: string;
  createdAt: string;
}

export interface InvitationDetails {
  firmName: string;
  organizationName: string;
  role: MembershipRole;
  emailMasked: string;
  expiresAt: string;
}

export interface Account {
  id: string;
  code: string;
  name: string;
  type: string;
  isPostable: boolean;
  isActive: boolean;
}

export interface FiscalYear {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: string;
}

export interface Period {
  id: string;
  periodNo: number;
  startDate: string;
  endDate: string;
  status: string;
}

export interface TrialBalanceRow {
  accountId: string;
  accountCode: string;
  accountName: string;
  debitTotal: string;
  creditTotal: string;
  balance: string;
}

export interface DayBookRow {
  entryId: string;
  entryDate: string;
  voucherType: string;
  voucherNumber: string;
  description: string;
  reference: string | null;
  totalDebit: string;
  totalCredit: string;
  lineCount: string;
}

export interface GeneralLedgerRow {
  entryId: string;
  entryDate: string;
  voucherType: string;
  voucherNumber: string;
  description: string;
  lineNo: number;
  debit: string;
  credit: string;
  runningBalance: string;
}

export interface CreatedFirmAndOrg {
  firmId: string;
  organizationId: string;
}
