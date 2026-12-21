export function quoteSqliteIdentifier(identifier: string): string {
  return identifier
    .split('.')
    .map((part) => (part === '*' ? part : `"${part.replaceAll('"', '""')}"`))
    .join('.');
}

export function sqliteLiteral(value: string | number | null): string {
  if (value === null) {
    return 'NULL';
  }
  return typeof value === 'string'
    ? `'${value.replaceAll("'", "''")}'`
    : String(value);
}
