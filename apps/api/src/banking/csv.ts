import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { parse } from 'csv-parse/sync';
import type {
  BankColumnMapping,
  BankPreviewError,
  BankStatementLinePreview,
  BankStatementPreview,
  BankPreviewTotals,
} from '@firmmanger/shared';

const MAX_MONEY = new Decimal('999999999999.99');
const MAX_CHARS = 1_000_000;
const MAX_ROWS = 5_000;
const MAX_COLUMNS = 200;
const MAX_HEADER_LENGTH = 200;
const MAX_FIELD_LENGTH = 1_000;

const dateAliases = ['date', 'transaction date', 'txn date', 'value date', 'posted date'];
const descriptionAliases = [
  'description',
  'details',
  'narration',
  'particulars',
  'memo',
  'transaction',
];
const amountAliases = ['amount', 'value', 'transaction amount'];
const debitAliases = ['debit', 'withdrawal', 'withdrawals', 'debit amount'];
const creditAliases = ['credit', 'deposit', 'deposits', 'credit amount'];
const referenceAliases = ['reference', 'ref', 'cheque', 'check', 'transaction id'];
const balanceAliases = ['balance', 'running balance'];

export class CsvParseError extends Error {}

export interface ParsedBankRow extends BankStatementLinePreview {
  fingerprint: string;
}

export interface ParsedBankStatement extends Omit<BankStatementPreview, 'rows'> {
  rows: ParsedBankRow[];
}

function stripBom(value: string): string {
  return value.charCodeAt(0) === 0xfeff ? value.slice(1) : value;
}

function normalizeHeader(value: string): string {
  return stripBom(value).trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeCsvText(value: string): string {
  return stripBom(value).replace(/\r\n?/g, '\n').trimEnd();
}

export function bankSourceHash(csvText: string): string {
  return createHash('sha256').update(normalizeCsvText(csvText), 'utf8').digest('hex');
}

function detectDelimiter(text: string): string {
  const firstLine = text.split('\n').find((line) => line.trim().length > 0) ?? '';
  const comma = (firstLine.match(/,/g) ?? []).length;
  const semicolon = (firstLine.match(/;/g) ?? []).length;

  return semicolon > comma ? ';' : ',';
}

function findHeader(headers: string[], aliases: string[]): string | null {
  for (const alias of aliases) {
    const match = headers.find((header) => normalizeHeader(header) === alias);

    if (match) {
      return match;
    }
  }

  return null;
}

export function detectBankMapping(headers: string[]): BankColumnMapping | null {
  const date = findHeader(headers, dateAliases);
  const description = findHeader(headers, descriptionAliases);

  if (!date || !description) {
    return null;
  }

  const amount = findHeader(headers, amountAliases);
  const debit = findHeader(headers, debitAliases);
  const credit = findHeader(headers, creditAliases);

  if (!amount && !(debit && credit)) {
    return null;
  }

  return {
    date,
    description,
    ...(amount ? { amount } : {}),
    ...(debit ? { debit } : {}),
    ...(credit ? { credit } : {}),
    ...(findHeader(headers, referenceAliases)
      ? { reference: findHeader(headers, referenceAliases)! }
      : {}),
    ...(findHeader(headers, balanceAliases)
      ? { balance: findHeader(headers, balanceAliases)! }
      : {}),
    dateFormat: 'iso',
    decimalSeparator: '.',
  };
}

function parseDate(raw: string, format: BankColumnMapping['dateFormat']): string {
  const value = raw.trim();
  let year: number;
  let month: number;
  let day: number;

  if (format === 'iso') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) {
      throw new Error('expected YYYY-MM-DD');
    }
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else {
    const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(value);
    if (!match) {
      throw new Error(format === 'dmy' ? 'expected DD/MM/YYYY' : 'expected MM/DD/YYYY');
    }
    const first = Number(match[1]);
    const second = Number(match[2]);
    year = Number(match[3]);
    if (year < 100) {
      year += year >= 70 ? 1900 : 2000;
    }
    if (format === 'dmy') {
      day = first;
      month = second;
    } else {
      month = first;
      day = second;
    }
  }

  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error('invalid calendar date');
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseMoney(raw: string, decimalSeparator: string): Decimal {
  let value = raw.trim();
  let negative = false;

  if (value.startsWith('(') && value.endsWith(')')) {
    negative = true;
    value = value.slice(1, -1);
  }

  value = value.replace(/[^0-9.,-]/g, '');

  if (value.startsWith('-')) {
    negative = !negative;
    value = value.slice(1);
  }

  if (value.includes('-')) {
    throw new Error('invalid amount');
  }

  if (decimalSeparator === ',') {
    value = value.replace(/\./g, '').replace(',', '.');
  } else {
    value = value.replace(/,/g, '');
  }

  if (value.startsWith('.')) {
    value = `0${value}`;
  }

  if (!/^\d+(\.\d{1,2})?$/.test(value)) {
    throw new Error('invalid amount');
  }

  const amount = new Decimal(value);

  if (amount.gt(MAX_MONEY)) {
    throw new Error('amount exceeds numeric(14,2)');
  }

  return negative ? amount.negated() : amount;
}

function normalizeDescription(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function fingerprint(
  date: string,
  amount: string,
  description: string,
  reference: string | null,
  occurrence: number,
): string {
  return createHash('sha256')
    .update(
      [date, amount, normalizeDescription(description), reference ?? '', occurrence].join('|'),
      'utf8',
    )
    .digest('hex');
}

function money(value: Decimal): string {
  return value.toFixed(2);
}

export function parseBankCsv(
  csvText: string,
  requestedMapping?: BankColumnMapping,
): ParsedBankStatement {
  if (csvText.length > MAX_CHARS) {
    throw new CsvParseError(`statement exceeds ${MAX_CHARS} characters`);
  }

  const text = normalizeCsvText(csvText);
  const delimiter = detectDelimiter(text);
  let records: string[][];

  try {
    records = parse(text, {
      delimiter,
      columns: false,
      skip_empty_lines: true,
      bom: true,
      trim: true,
      relax_column_count: true,
    }) as string[][];
  } catch (error) {
    throw new CsvParseError(
      error instanceof Error ? `could not parse CSV: ${error.message}` : 'could not parse CSV',
    );
  }

  if (records.length === 0) {
    throw new CsvParseError('statement is empty');
  }

  const headers = records[0]!.map((header) => header.trim());
  const normalizedHeaders = headers.map(normalizeHeader);

  if (
    headers.length === 0 ||
    headers.length > MAX_COLUMNS ||
    headers.some((header) => header.length === 0 || header.length > MAX_HEADER_LENGTH) ||
    new Set(normalizedHeaders).size !== normalizedHeaders.length
  ) {
    throw new CsvParseError('invalid or duplicate CSV headers');
  }

  const mapping = requestedMapping ?? detectBankMapping(headers);

  if (!mapping) {
    throw new CsvParseError(
      'could not detect date, description, and amount (or debit/credit) columns',
    );
  }

  const index = new Map(normalizedHeaders.map((header, position) => [header, position]));

  function mappedIndex(header: string | null | undefined, field: string): number | null {
    if (!header) {
      return null;
    }

    const position = index.get(normalizeHeader(header));

    if (position === undefined) {
      throw new CsvParseError(`${field} column "${header}" is missing`);
    }

    return position;
  }

  const dateIndex = mappedIndex(mapping.date, 'date');
  const descriptionIndex = mappedIndex(mapping.description, 'description');
  const amountIndex = mappedIndex(mapping.amount, 'amount');
  const debitIndex = mappedIndex(mapping.debit, 'debit');
  const creditIndex = mappedIndex(mapping.credit, 'credit');
  const referenceIndex = mappedIndex(mapping.reference, 'reference');
  const balanceIndex = mappedIndex(mapping.balance, 'balance');

  if (dateIndex === null || descriptionIndex === null) {
    throw new CsvParseError('date and description columns are required');
  }

  if (amountIndex === null && (debitIndex === null || creditIndex === null)) {
    throw new CsvParseError('map either amount or both debit and credit');
  }

  const rows: ParsedBankRow[] = [];
  const errors: BankPreviewError[] = [];
  const occurrences = new Map<string, number>();
  let inflow = new Decimal(0);
  let outflow = new Decimal(0);
  let net = new Decimal(0);
  let firstBalance: Decimal | null = null;
  let firstBalanceAmount: Decimal | null = null;
  let lastBalance: Decimal | null = null;
  let previousBalance: Decimal | null = null;

  for (let rowIndex = 1; rowIndex < records.length; rowIndex += 1) {
    const record = records[rowIndex]!;
    const rowNumber = rowIndex + 1;

    if (rowIndex > MAX_ROWS) {
      errors.push({ row: rowNumber, message: `more than ${MAX_ROWS} data rows` });
      break;
    }

    if (record.some((field) => field.length > MAX_FIELD_LENGTH)) {
      errors.push({ row: rowNumber, field: 'row', message: 'field is too long' });
      continue;
    }

    const rawDate = record[dateIndex]?.trim() ?? '';
    const rawDescription = record[descriptionIndex]?.trim() ?? '';
    const rawReference = referenceIndex === null ? '' : (record[referenceIndex]?.trim() ?? '');
    const rawBalance = balanceIndex === null ? '' : (record[balanceIndex]?.trim() ?? '');

    if (rawDescription.length === 0) {
      errors.push({ row: rowNumber, field: 'description', message: 'description is required' });
      continue;
    }

    let date: string;
    let amount: Decimal;
    let balance: Decimal | null = null;

    try {
      date = parseDate(rawDate, mapping.dateFormat ?? 'iso');
    } catch (error) {
      errors.push({
        row: rowNumber,
        field: 'date',
        message: error instanceof Error ? error.message : 'invalid date',
      });
      continue;
    }

    try {
      if (amountIndex !== null) {
        amount = parseMoney(record[amountIndex] ?? '', mapping.decimalSeparator ?? '.');
      } else {
        const debitRaw = record[debitIndex!]?.trim() ?? '';
        const creditRaw = record[creditIndex!]?.trim() ?? '';
        const debit = debitRaw
          ? parseMoney(debitRaw, mapping.decimalSeparator ?? '.')
          : new Decimal(0);
        const credit = creditRaw
          ? parseMoney(creditRaw, mapping.decimalSeparator ?? '.')
          : new Decimal(0);

        if (debit.lt(0) || credit.lt(0)) {
          throw new Error('debit and credit must be non-negative');
        }
        if (!debit.isZero() && !credit.isZero()) {
          throw new Error('only one of debit or credit may be populated');
        }

        amount = credit.minus(debit);
      }

      if (amount.isZero()) {
        throw new Error('amount must be greater than zero');
      }

      if (amount.decimalPlaces() > 2) {
        throw new Error('amount has more than 2 decimals');
      }

      if (rawBalance.length > 0) {
        balance = parseMoney(rawBalance, mapping.decimalSeparator ?? '.');
      }
    } catch (error) {
      errors.push({
        row: rowNumber,
        field: 'amount',
        message: error instanceof Error ? error.message : 'invalid amount',
      });
      continue;
    }

    if (rawReference.length > 500) {
      errors.push({ row: rowNumber, field: 'reference', message: 'reference is too long' });
      continue;
    }

    const occurrenceKey = [
      date,
      money(amount),
      normalizeDescription(rawDescription),
      rawReference,
    ].join('|');
    const occurrence = (occurrences.get(occurrenceKey) ?? 0) + 1;
    occurrences.set(occurrenceKey, occurrence);

    const line: ParsedBankRow = {
      lineNo: rowIndex,
      date,
      description: rawDescription,
      reference: rawReference.length > 0 ? rawReference : null,
      amount: money(amount),
      balance: balance ? money(balance) : null,
      fingerprint: fingerprint(
        date,
        money(amount),
        rawDescription,
        rawReference.length > 0 ? rawReference : null,
        occurrence,
      ),
    };

    if (balance) {
      if (firstBalance === null) {
        firstBalance = balance;
        firstBalanceAmount = amount;
      }
      lastBalance = balance;

      if (previousBalance !== null) {
        const expected = previousBalance.plus(amount);
        if (expected.minus(balance).abs().gt(0.01)) {
          errors.push({
            row: rowNumber,
            field: 'balance',
            message: 'balance does not continue from the previous row',
          });
        }
      }

      previousBalance = balance;
    }

    if (amount.gt(0)) {
      inflow = inflow.plus(amount);
    } else {
      outflow = outflow.plus(amount.abs());
    }
    net = net.plus(amount);
    rows.push(line);
  }

  const suggestedOpening =
    firstBalance !== null && firstBalanceAmount !== null
      ? firstBalance.minus(firstBalanceAmount).toFixed(2)
      : null;

  return {
    headers,
    detectedMapping: mapping,
    rows,
    errors,
    totals: {
      count: rows.length,
      inflow: money(inflow),
      outflow: money(outflow),
      net: money(net),
    } satisfies BankPreviewTotals,
    suggestedOpening,
    suggestedClosing: lastBalance ? money(lastBalance) : null,
    suggestedPeriodStart: rows[0]?.date ?? null,
    suggestedPeriodEnd: rows.at(-1)?.date ?? null,
    duplicateHints: 0,
  };
}
