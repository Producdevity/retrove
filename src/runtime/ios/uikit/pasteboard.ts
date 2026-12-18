import { GuestStorageKey } from "../../../storage/guest-keys";
import {
  IMAGE_TYPES,
  PasteboardInfoKey,
  PasteboardName,
  PasteboardNotification,
  PasteboardType,
  typesOf,
  valueOf,
  type Board,
  type PasteboardHost,
} from "./pasteboard-board";
import { installPasteboardSets } from "./pasteboard-sets";
import {
  restoreItems,
  serializeItems,
  type PasteboardItem,
  type Payload,
} from "./pasteboard-items";
const CLASS = "UIPasteboard";
const PREFIX = GuestStorageKey.Pasteboard;
const TYPE_SUFFIX = ".types";
/** Array-valued data symbols: the type lists UIPasteboard exports. */
export const PasteboardTypeLists: Readonly<Record<string, readonly string[]>> = {
  _UIPasteboardTypeListString: [PasteboardType.Text, "public.text"],
  _UIPasteboardTypeListURL: [PasteboardType.Url],
  _UIPasteboardTypeListColor: [PasteboardType.Color],
  _UIPasteboardTypeListImage: IMAGE_TYPES,
};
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
    const value = valueOf(board, PasteboardType.Text);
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
    if (legacy !== null && !items[0]?.has(PasteboardType.Text))
      items[0] = new Map([...(items[0] ?? []), [PasteboardType.Text, legacy]]);
    const pointer = host.alloc(klass);
    byName.set(name, pointer);
    boards.set(pointer, {
      name,
      key,
      items,
      persistent: name === PasteboardName.General || legacy !== null || typed !== null,
      changes: 0,
    });
    return pointer;
  };
  host.method(CLASS, true, "generalPasteboard", () => open(PasteboardName.General, true));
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
  installEditing(host, { byName, get, persist });
  host.method(CLASS, false, "dealloc", (self) => {
    const board = get(self);
    boards.delete(self);
    if (byName.get(board.name) === self) byName.delete(board.name);
    host.destroy(self);
  });
}
interface Registry {
  readonly byName: Map<string, number>;
  readonly get: (self: number) => Board;
  readonly persist: (board: Board) => void;
}
/** Edits that notify observers, and the removal of whole pasteboards. */
function installEditing(host: PasteboardHost, { byName, get, persist }: Registry): void {
  const edit = async (board: Board, change: () => void) => {
    const before = typesOf(board);
    change();
    board.changes++;
    persist(board);
    const after = typesOf(board),
      added = after.filter((type) => !before.includes(type)),
      removed = before.filter((type) => !after.includes(type));
    await host.notify(PasteboardNotification.Changed, pointerOf(board), {
      ...(added.length && { [PasteboardInfoKey.Added]: added }),
      ...(removed.length && { [PasteboardInfoKey.Removed]: removed }),
    });
  };
  const pointerOf = (board: Board) => byName.get(board.name) ?? 0;
  installValues(host, get, edit);
  installPasteboardSets(host, get, edit);
  host.method(CLASS, true, "removePasteboardWithName:", async (_, args) => {
    const name = host.text(args(0)),
      pointer = byName.get(name);
    if (name === PasteboardName.General || name === PasteboardName.Find) return;
    const key = PREFIX + host.identifier + "." + name;
    host.save(key, null);
    host.save(key + TYPE_SUFFIX, null);
    if (!pointer) return;
    byName.delete(name);
    const board = get(pointer);
    board.items = [];
    board.persistent = false;
    await host.notify(PasteboardNotification.Removed, pointer);
  });
}
function installValues(
  host: PasteboardHost,
  get: (self: number) => Board,
  edit: (board: Board, change: () => void) => Promise<void>,
): void {
  host.method(CLASS, false, "string", (self) => {
    const value = valueOf(get(self), PasteboardType.Text);
    return value === undefined
      ? 0
      : host.string(typeof value === "string" ? value : new TextDecoder().decode(value));
  });
  host.method(CLASS, false, "setString:", (self, args) => {
    const board = get(self);
    return edit(board, () => {
      board.items = args(0) ? [new Map([[PasteboardType.Text, host.text(args(0))]])] : [];
    });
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
      return edit(board, () => {
        const item = (board.items[0] ??= new Map<string, Payload>());
        if (pointer) item.set(type, payload(host, pointer));
        else item.delete(type);
        if (!item.size) board.items.shift();
      });
    });
  host.method(CLASS, false, "URL", (self) => {
    const value = valueOf(get(self), PasteboardType.Url);
    return typeof value === "string" && URL.canParse(value) ? host.url(new URL(value)) : 0;
  });
  host.method(CLASS, false, "setURL:", (self, args) => {
    const href = host.urlValue(args(0))?.href,
      board = get(self);
    return edit(board, () => {
      board.items = href ? [new Map([[PasteboardType.Url, href]])] : [];
    });
  });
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
    const board = get(self);
    return edit(board, () => {
      board.items = args(0) ? contents(args(0)) : [];
    });
  });
  host.method(CLASS, false, "addItems:", (self, args) => {
    const board = get(self);
    return edit(board, () => {
      if (args(0)) board.items.push(...contents(args(0)));
    });
  });
}

function payload(host: PasteboardHost, pointer: number): Payload {
  if (host.isKind(pointer, "NSData")) return host.bytes(pointer).slice();
  if (host.isKind(pointer, "NSString")) return host.text(pointer);
  const url = host.urlValue(pointer);
  if (url) return url.href;
  throw new Error("Unsupported guest pasteboard value.");
}
