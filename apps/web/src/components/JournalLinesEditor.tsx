import type { Account, JournalLineDraft } from '../lib/types';

interface JournalLinesEditorProps {
  accounts: Account[];
  lines: JournalLineDraft[];
  onChange: (lines: JournalLineDraft[]) => void;
  disabled?: boolean;
}

export function JournalLinesEditor({
  accounts,
  lines,
  onChange,
  disabled = false,
}: JournalLinesEditorProps) {
  const postableAccounts = accounts.filter((account) => account.isPostable && account.isActive);

  function updateLine(index: number, patch: Partial<JournalLineDraft>) {
    onChange(lines.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line)));
  }

  function addLine() {
    onChange([
      ...lines,
      {
        accountId: postableAccounts[0]?.id ?? '',
        debit: '0',
        credit: '0',
      },
    ]);
  }

  function removeLine(index: number) {
    onChange(lines.filter((_, lineIndex) => lineIndex !== index));
  }

  return (
    <div className="lines-editor">
      <div className="lines-head">
        <span>Account</span>
        <span>Debit</span>
        <span>Credit</span>
        <span>Description</span>
        <span />
      </div>
      {lines.map((line, index) => (
        <div className="line-row" key={`${index}-${line.accountId}`}>
          <select
            value={line.accountId}
            onChange={(event) => updateLine(index, { accountId: event.target.value })}
            disabled={disabled}
            aria-label={`Line ${index + 1} account`}
          >
            <option value="">Select account</option>
            {postableAccounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.code} · {account.name}
              </option>
            ))}
          </select>
          <input
            value={line.debit}
            onChange={(event) => updateLine(index, { debit: event.target.value })}
            inputMode="decimal"
            disabled={disabled}
            aria-label={`Line ${index + 1} debit`}
          />
          <input
            value={line.credit}
            onChange={(event) => updateLine(index, { credit: event.target.value })}
            inputMode="decimal"
            disabled={disabled}
            aria-label={`Line ${index + 1} credit`}
          />
          <input
            value={line.description ?? ''}
            onChange={(event) => updateLine(index, { description: event.target.value })}
            disabled={disabled}
            placeholder="Optional"
            aria-label={`Line ${index + 1} description`}
          />
          <button
            type="button"
            className="button-icon"
            onClick={() => removeLine(index)}
            disabled={disabled || lines.length <= 2}
            aria-label={`Remove line ${index + 1}`}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="button-ghost"
        onClick={addLine}
        disabled={disabled || postableAccounts.length === 0}
      >
        Add line
      </button>
    </div>
  );
}
