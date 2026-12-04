/**
 * Runtime guards for UNTRUSTED player input (`unknown`).
 *
 * Accepted data contract (documented in CARD_ENGINE_IMPLEMENTATION.md §10):
 *   - objects: plain records (prototype Object.prototype or null), own
 *     enumerable string keys only, exactly the keys of the schema;
 *   - arrays: real, DENSE arrays (every index 0..length-1 is an own property);
 *     holes, `undefined`, `null` or wrongly typed items reject the whole input;
 *   - strings: non-empty; numbers: checked by the consumer (integers / cells).
 * Not supported (out of scope): Proxies and objects whose getters run code.
 *
 * These guards never throw for JSON-like input, so a malformed action always
 * becomes an explicit error code instead of an exception deeper in the engine.
 */
export type InputRecord = Readonly<Record<string, unknown>>;

export function isPlainRecord(v: unknown): v is InputRecord {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Exactly these own enumerable string keys (and no symbol keys). */
export function hasExactKeys(o: InputRecord, keys: readonly string[]): boolean {
  if (Object.getOwnPropertySymbols(o).length > 0) return false;
  const own = Object.keys(o);
  if (own.length !== keys.length) return false;
  for (const k of keys) {
    if (!Object.hasOwn(o, k)) return false;
  }
  return true;
}

export const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * Parse a dense array item by item. Returns null for non-arrays, lengths
 * outside [min, max], holes, or any item `parseItem` rejects. Explicit index
 * loop on purpose: map / some / every / filter skip holes.
 */
export function parseDenseArray<T>(
  value: unknown,
  min: number,
  max: number,
  parseItem: (item: unknown) => T | null,
): T[] | null {
  if (!Array.isArray(value)) return null;
  const arr: readonly unknown[] = value;
  if (arr.length < min || arr.length > max) return null;
  const out: T[] = [];
  for (let i = 0; i < arr.length; i += 1) {
    if (!Object.hasOwn(arr, i)) return null;
    const parsed = parseItem(arr[i]);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
}

/** Plain {x, y} with number fields (cell validity is checked by the rules). */
export function parsePositionInput(v: unknown): { x: number; y: number } | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['x', 'y'])) return null;
  const x = v['x'];
  const y = v['y'];
  return typeof x === 'number' && typeof y === 'number' ? { x, y } : null;
}
