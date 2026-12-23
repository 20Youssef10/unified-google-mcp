/**
 * Shared Firestore value conversion for the curated direct adapters.
 *
 * H-12: the two hand-rolled copies had diverged — `firebase/firestore.ts`
 * stringified `null`, arrays and objects (`String(['a','b'])` -> "a,b",
 * `String({...})` -> "[object Object]"), silently corrupting writes and
 * making `IN` queries (which require `arrayValue`) impossible. One
 * implementation now handles the full JSON value space.
 */

export interface FirestoreValue {
  nullValue?: null;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  stringValue?: string;
  arrayValue?: { values?: FirestoreValue[] };
  mapValue?: { fields?: Record<string, FirestoreValue> };
}

/** Convert one JSON value into a Firestore `Value` protobuf field. */
export function wrapFirestoreValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((item) => wrapFirestoreValue(item)) } };
  }
  if (typeof value === 'object') {
    return { mapValue: { fields: toFirestoreFields(value as Record<string, unknown>) } };
  }
  return { stringValue: String(value) };
}

/** Convert a flat JSON object into a Firestore `fields` map. */
export function toFirestoreFields(fields: Record<string, unknown>): Record<string, FirestoreValue> {
  const out: Record<string, FirestoreValue> = {};
  for (const [key, value] of Object.entries(fields)) {
    out[key] = wrapFirestoreValue(value);
  }
  return out;
}
