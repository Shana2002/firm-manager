import { describe, expect, it } from 'vitest';
import { parseBankCsv, CsvParseError } from './csv.js';

describe('bank CSV parser', () => {
  it('parses signed amounts, balances, and totals', () => {
    const parsed = parseBankCsv(
      'Date,Description,Amount,Balance\r\n2026-01-01,Deposit,100.00,1100.00\r\n2026-01-02,Coffee,-20.00,1080.00\r\n',
    );

    expect(parsed.detectedMapping.amount).toBe('Amount');
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({ date: '2026-01-01', amount: '100.00' });
    expect(parsed.rows[1]).toMatchObject({ date: '2026-01-02', amount: '-20.00' });
    expect(parsed.totals).toEqual({
      count: 2,
      inflow: '100.00',
      outflow: '20.00',
      net: '80.00',
    });
    expect(parsed.suggestedOpening).toBe('1000.00');
    expect(parsed.suggestedClosing).toBe('1080.00');
    expect(parsed.rows[0]?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('parses debit and credit columns as credit minus debit', () => {
    const parsed = parseBankCsv(
      'Date,Description,Debit,Credit\n2026-01-01,Deposit,,100.00\n2026-01-02,Withdrawal,25.00,\n',
    );

    expect(parsed.rows.map((row) => row.amount)).toEqual(['100.00', '-25.00']);
    expect(parsed.detectedMapping.debit).toBe('Debit');
    expect(parsed.detectedMapping.credit).toBe('Credit');
  });

  it('supports dmy dates, quoted commas, BOM, and comma decimals', () => {
    const parsed = parseBankCsv(
      '\uFEFFDate;Description;Amount\n01/02/2026;"Coffee, tea";-1.234,50\n',
      {
        date: 'Date',
        description: 'Description',
        amount: 'Amount',
        dateFormat: 'dmy',
        decimalSeparator: ',',
      },
    );

    expect(parsed.rows[0]).toMatchObject({
      date: '2026-02-01',
      description: 'Coffee, tea',
      amount: '-1234.50',
    });
  });

  it('reports invalid amounts and balance gaps without dropping valid rows', () => {
    const parsed = parseBankCsv(
      'Date,Description,Amount,Balance\n2026-01-01,Deposit,100.00,1100.00\n2026-01-02,Bad,0.00,1100.00\n2026-01-03,Coffee,-20.00,900.00\n',
    );

    expect(parsed.rows).toHaveLength(2);
    expect(parsed.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ row: 3, field: 'amount' })]),
    );
  });

  it('reports a balance continuity gap', () => {
    const parsed = parseBankCsv(
      'Date,Description,Amount,Balance\n2026-01-01,Deposit,100.00,1100.00\n2026-01-02,Coffee,-20.00,900.00\n',
    );

    expect(parsed.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ row: 3, field: 'balance' })]),
    );
  });

  it('rejects missing mapped columns and undetectable statements', () => {
    expect(() => parseBankCsv('Foo,Bar\n1,2\n')).toThrow(CsvParseError);
    expect(() =>
      parseBankCsv('Date,Description,Amount\n2026-01-01,X,1.00\n', {
        date: 'Missing',
        description: 'Description',
        amount: 'Amount',
      }),
    ).toThrow(CsvParseError);
  });

  it('creates distinct fingerprints for identical rows', () => {
    const parsed = parseBankCsv(
      'Date,Description,Amount\n2026-01-01,Fee,-5.00\n2026-01-01,Fee,-5.00\n',
    );

    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]?.fingerprint).not.toBe(parsed.rows[1]?.fingerprint);
  });
});
