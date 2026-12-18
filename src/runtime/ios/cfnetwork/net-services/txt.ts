const EQUALS = 0x3d;
const MIN_KEY_CHARACTER = 0x20;
const MAX_KEY_CHARACTER = 0x7e;
/** A DNS-SD TXT entry is one length byte followed by at most this many bytes. */
const MAX_ENTRY_BYTES = 0xff;
const LENGTH_BYTES = 1;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type TxtEntries = readonly (readonly [string, Uint8Array])[];

function validKey(key: string): boolean {
  if (!key) return false;
  const bytes = encoder.encode(key);
  return (
    bytes.length === key.length &&
    bytes.every((byte) => byte >= MIN_KEY_CHARACTER && byte <= MAX_KEY_CHARACTER && byte !== EQUALS)
  );
}

/** Splits a TXT record into key/value pairs; undefined when an entry overruns the record. */
export function parseTxt(record: Uint8Array): Map<string, Uint8Array> | undefined {
  const entries = new Map<string, Uint8Array>();
  let offset = 0;
  while (offset < record.length) {
    const length = record[offset] ?? 0,
      start = offset + LENGTH_BYTES,
      end = start + length;
    if (end > record.length) return undefined;
    offset = end;
    if (!length) continue;
    const entry = record.subarray(start, end),
      separator = entry.indexOf(EQUALS),
      keyBytes = separator < 0 ? entry : entry.subarray(0, separator);
    if (!keyBytes.length) continue;
    const key = decoder.decode(keyBytes);
    if (!entries.has(key))
      entries.set(key, separator < 0 ? new Uint8Array() : entry.slice(separator + 1));
  }
  return entries;
}

/** Flattens key/value pairs into a TXT record; undefined when a key or entry is not representable. */
export function buildTxt(entries: TxtEntries): Uint8Array | undefined {
  const parts: Uint8Array[] = [],
    seen = new Set<string>();
  for (const [key, value] of entries) {
    const folded = key.toLowerCase();
    if (!validKey(key) || seen.has(folded)) return undefined;
    seen.add(folded);
    const entry = new Uint8Array(key.length + 1 + value.length);
    if (entry.length > MAX_ENTRY_BYTES) return undefined;
    entry.set(encoder.encode(key));
    entry[key.length] = EQUALS;
    entry.set(value, key.length + 1);
    parts.push(Uint8Array.of(entry.length), entry);
  }
  if (!parts.length) return new Uint8Array(LENGTH_BYTES);
  return Uint8Array.from(parts.flatMap((part) => [...part]));
}
