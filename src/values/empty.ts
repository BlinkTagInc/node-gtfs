export function isEmptyGtfsValue(
  value: unknown,
): value is '' | null | undefined {
  return value === '' || value === null || value === undefined;
}
