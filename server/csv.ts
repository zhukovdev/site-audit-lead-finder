const FORMULA_TRIGGERS = new Set(['=', '@', '\t', '\r']);
const SAFE_SIGNED_LITERAL_RE = /^[+-][\d\s().-]+$/;

/**
 * Neutralizes Spreadsheet / DDE formula injection (`=CMD|...`, `@SUM(...)`, `+cmd...`)
 * while preserving normal phone numbers (`+7 (495) 123-45-67`) and signed numbers (`-15`),
 * then quotes per RFC 4180.
 */
export function sanitizeAndEscapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);

  if (str.length > 0) {
    const first = str[0];
    if (
      FORMULA_TRIGGERS.has(first) ||
      ((first === '+' || first === '-') && !SAFE_SIGNED_LITERAL_RE.test(str))
    ) {
      str = `'${str}`;
    }
  }

  if (/[",\r\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}
