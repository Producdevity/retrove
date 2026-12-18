import { GuestStorageKey } from "../../../storage/guest-keys";
import type { FoundationHost } from "../objc/host";
import {
  restoreItems,
  serializeItems,
  type PasteboardItem,
  type Payload,
} from "./pasteboard-items";
const CLASS = "UIPasteboard";
const PREFIX = GuestStorageKey.Pasteboard;
const GENERAL = "com.apple.UIKit.pboard.general";
const TEXT_TYPE = "public.utf8-plain-text";
const TYPE_SUFFIX = ".types";
const URL_TYPE = "public.url";
/** Array-valued data symbols: the type lists UIPasteboard exports. */
export const PasteboardTypeLists: Readonly<Record<string, readonly string[]>> = {
  _UIPasteboardTypeListString: [TEXT_TYPE, "public.text"],
};
interface Board {
  readonly name: string;
  readonly key: string;
  items: PasteboardItem[];
  persistent: boolean;
  changes: number;
}
interface PasteboardHost extends FoundationHost {
  readonly identifier: string;
  read(key: string): string | null;
  save(key: string, value: string | null): void;
  bytes(pointer: number): Uint8Array;
  isKind(pointer: number, name: string): boolean;
  property(value: unknown): number;
  items(pointer: number): number[];
  entries(dictionary: number): [number, number][];
  url(value: URL): number;
  urlValue(pointer: number): URL | undefined;
  unique(): string;
}
/** The first item's value for a type, which is what the single-value accessors read. */
const valueOf = (board: Board, type: string) => board.items[0]?.get(type);

export function installPasteboards(host: PasteboardHost): void {
  const klass = host.hostClass(CLASS, "NSObject"),
    byName = new Map<string, number>(),
    boards = new Map<number, Board>();
  const get = (self: number) => {
    const board = boards.get(self);
    if (!board) throw new Error("Unknown guest pasteboard.");
    return board;
  };
  const persist = (board: Board) => {
    const value = valueOf(board, TEXT_TYPE);
    host.save(board.key, board.persistent && typeof value === "string" ? value : null);
    host.save(board.key + TYPE_SUFFIX, board.persistent ? serializeItems(board.items) : null);
  };
  const open = (name: string, create: boolean): number => {
    const existing = byName.get(name);
    if (existing) return existing;
    const key = PREFIX + host.identifier + "." + name,
      legacy = host.read(key),
      typed = host.read(key + TYPE_SUFFIX);
    if (!create && legacy === null && typed === null) return 0;
    const items = restoreItems(typed);
    if (legacy !== null && !items[0]?.has(TEXT_TYPE))
      items[0] = new Map([...(items[0] ?? []), [TEXT_TYPE, legacy]]);
    const pointer = host.alloc(klass);
    byName.set(name, pointer);
    boards.set(pointer, {
      name,
      key,
      items,
      persistent: name === GENERAL || legacy !== null || typed !== null,
      changes: 0,
    });
    return pointer;
  };
  host.method(CLASS, true, "generalPasteboard", () => open(GENERAL, true));
  host.method(CLASS, true, "pasteboardWithUniqueName", () => open(host.unique(), true));
  host.method(CLASS, true, "pasteboardWithName:create:", (_, args) =>
    args(0) ? open(host.text(args(0)), Boolean(args(1))) : 0,
  );
  host.method(CLASS, false, "name", (self) => host.string(get(self).name));
  host.method(CLASS, false, "isPersistent", (self) => Number(get(self).persistent));
  host.method(CLASS, false, "setPersistent:", (self, args) => {
    const board = get(self);
    board.persistent = Boolean(args(0));
    persist(board);
  });
  host.method(CLASS, false, "changeCount", (self) => get(self).changes);
  host.method(CLASS, false, "numberOfItems", (self) => get(self).items.length);
  host.method(CLASS, false, "pasteboardTypes", (self) =>
    host.property([...(get(self).items[0]?.keys() ?? [])]),
  );
  host.method(CLASS, false, "containsPasteboardTypes:", (self, args) =>
    Number(
      host.items(args(0)).some((type) => get(self).items.some((item) => item.has(host.text(type)))),
    ),
  );
  installValues(host, get, persist);
  host.method(CLASS, false, "dealloc", (self) => {
    const board = get(self);
    boards.delete(self);
    byName.delete(board.name);
    host.destroy(self);
  });
}
function installValues(
  host: PasteboardHost,
  get: (self: number) => Board,
  persist: (board: Board) => void,
): void {
  const changed = (board: Board) => {
    board.changes++;
    persist(board);
  };
  host.method(CLASS, false, "string", (self) => {
    const value = valueOf(get(self), TEXT_TYPE);
    return value === undefined
      ? 0
      : host.string(typeof value === "string" ? value : new TextDecoder().decode(value));
  });
  host.method(CLASS, false, "setString:", (self, args) => {
    const board = get(self);
    board.items = args(0) ? [new Map([[TEXT_TYPE, host.text(args(0))]])] : [];
    changed(board);
  });
  host.method(CLASS, false, "valueForPasteboardType:", (self, args) =>
    host.property(valueOf(get(self), host.text(args(0)))),
  );
  host.method(CLASS, false, "dataForPasteboardType:", (self, args) => {
    const value = valueOf(get(self), host.text(args(0)));
    return value === undefined
      ? 0
      : host.property(typeof value === "string" ? new TextEncoder().encode(value) : value);
  });
  for (const selector of ["setValue:forPasteboardType:", "setData:forPasteboardType:"])
    host.method(CLASS, false, selector, (self, args) => {
      const pointer = args(0),
        type = host.text(args(1)),
        board = get(self);
      if (!type) throw new Error("Pasteboard type is empty.");
      const item = (board.items[0] ??= new Map<string, Payload>());
      if (pointer) item.set(type, payload(host, pointer));
      else item.delete(type);
      if (!item.size) board.items.shift();
      changed(board);
    });
  installURLs(host, get, changed);
  host.method(CLASS, false, "items", (self) =>
    host.property(get(self).items.map((item) => Object.fromEntries(item))),
  );
  const contents = (items: number): PasteboardItem[] =>
    host
      .items(items)
      .map(
        (item) =>
          new Map(
            host
              .entries(item)
              .map(([type, value]): [string, Payload] => [host.text(type), payload(host, value)]),
          ),
      );
  host.method(CLASS, false, "setItems:", (self, args) => {
    get(self).items = args(0) ? contents(args(0)) : [];
    changed(get(self));
  });
  host.method(CLASS, false, "addItems:", (self, args) => {
    if (args(0)) get(self).items.push(...contents(args(0)));
    changed(get(self));
  });
}

function installURLs(
  host: PasteboardHost,
  get: (self: number) => Board,
  changed: (board: Board) => void,
): void {
  host.method(CLASS, false, "URL", (self) => {
    const value = valueOf(get(self), URL_TYPE);
    return typeof value === "string" && URL.canParse(value) ? host.url(new URL(value)) : 0;
  });
  host.method(CLASS, false, "setURL:", (self, args) => {
    const href = host.urlValue(args(0))?.href;
    get(self).items = href ? [new Map([[URL_TYPE, href]])] : [];
    changed(get(self));
  });
}

function payload(host: PasteboardHost, pointer: number): Payload {
  if (host.isKind(pointer, "NSData")) return host.bytes(pointer).slice();
  if (host.isKind(pointer, "NSString")) return host.text(pointer);
  const url = host.urlValue(pointer);
  if (url) return url.href;
  throw new Error("Unsupported guest pasteboard value.");
}
