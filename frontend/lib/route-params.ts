/** Parses the `[tumStreamId]` route segment; null for anything but an ID. */
export function parseStreamIdParam(value: string): number | null {
  if (!/^\d{1,16}$/.test(value)) {
    return null;
  }
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
