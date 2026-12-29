function escapeCell(value: unknown): string {
  let text = typeof value === 'object' && value !== null
    ? JSON.stringify(value)
    : String(value ?? '');

  // Prevent spreadsheet formula injection.
  if (/^\s*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) {
    text = "'" + text;
  }

  return '"' + text.replaceAll('"', '""') + '"';
}

export function toCsv(
  records: Record<string, unknown>[]
): string {
  if (!records.length) return '';

  const fields = Object.keys(records[0]);

  return [
    fields.map(escapeCell).join(','),
    ...records.map(record =>
      fields.map(field => escapeCell(record[field])).join(',')
    )
  ].join('\r\n') + '\r\n';
}
