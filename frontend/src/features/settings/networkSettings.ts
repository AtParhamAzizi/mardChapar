export function parseConcurrencyLimit(value: string) {
  if (!/^\d{1,3}$/.test(value)) return;
  const limit = Number(value);
  return limit >= 1 && limit <= 100 ? limit : undefined;
}
