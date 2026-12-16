import { isRecord } from "../../../domain/validation";

const BYTE_MAX = 255;
/** Larger values last for the session only: pasteboards share localStorage with the saved games. */
const PERSISTED_BYTES = 65536;
export type Payload = string | Uint8Array;
/** One pasteboard item: its value in each representation. */
export type PasteboardItem = Map<string, Payload>;

function restoredBytes(value: unknown): Uint8Array {
  if (!Array.isArray(value)) throw new Error("Invalid pasteboard data.");
  const bytes: readonly unknown[] = value;
  return Uint8Array.from(
    bytes.map((byte) => {
      if (typeof byte !== "number" || !Number.isInteger(byte) || byte < 0 || byte > BYTE_MAX)
        throw new Error("Invalid pasteboard byte.");
      return byte;
    }),
  );
}
function restoredItem(value: unknown): PasteboardItem {
  if (!isRecord(value)) throw new Error("Invalid pasteboard contents.");
  return new Map(
    Object.entries(value).map(([type, entry]): [string, Payload] => [
      type,
      typeof entry === "string" ? entry : restoredBytes(entry),
    ]),
  );
}
/** Reads stored items; a lone record is how a single item used to be stored. */
export function restoreItems(raw: string | null): PasteboardItem[] {
  if (raw === null) return [];
  const parsed: unknown = JSON.parse(raw);
  const items: readonly unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  return items.map(restoredItem).filter((item) => item.size);
}
export function serializeItems(items: readonly PasteboardItem[]): string {
  return JSON.stringify(
    items.map((item) =>
      Object.fromEntries(
        [...item]
          .filter(([, value]) => value.length <= PERSISTED_BYTES)
          .map(([type, value]) => [type, typeof value === "string" ? value : Array.from(value)]),
      ),
    ),
  );
}
