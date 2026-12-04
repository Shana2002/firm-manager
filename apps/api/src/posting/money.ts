import { Decimal } from 'decimal.js';

const MONEY_PATTERN = /^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$/;

export const MAX_MONEY = new Decimal('999999999999.99');

export function parseMoney(value: string, field = 'amount'): Decimal {
  if (typeof value !== 'string' || !MONEY_PATTERN.test(value)) {
    throw new Error(`${field} must be a non-negative decimal string with at most 2 decimals`);
  }

  const amount = new Decimal(value);

  if (amount.gt(MAX_MONEY)) {
    throw new Error(`${field} exceeds numeric(14,2)`);
  }

  return amount;
}

export interface BalancedAmounts {
  totalDebit: Decimal;
  totalCredit: Decimal;
}

export function assertBalanced(
  lines: ReadonlyArray<{ debit: string; credit: string }>,
): BalancedAmounts {
  let totalDebit = new Decimal(0);
  let totalCredit = new Decimal(0);

  lines.forEach((line, index) => {
    const debit = parseMoney(line.debit, `lines[${index}].debit`);
    const credit = parseMoney(line.credit, `lines[${index}].credit`);

    if (debit.isZero() === credit.isZero()) {
      throw new Error(`lines[${index}] must debit or credit, not both`);
    }

    totalDebit = totalDebit.plus(debit);
    totalCredit = totalCredit.plus(credit);
  });

  if (totalDebit.isZero() || !totalDebit.eq(totalCredit)) {
    throw new Error('voucher is not balanced');
  }

  if (totalDebit.gt(MAX_MONEY)) {
    throw new Error('voucher total exceeds numeric(14,2)');
  }

  return { totalDebit, totalCredit };
}
