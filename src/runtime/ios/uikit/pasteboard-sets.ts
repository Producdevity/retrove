import { ExceptionName, GuestRaise } from "../foundation/exceptions";
import { Argument } from "../objc/host";
import { PasteboardType, type Board, type PasteboardHost } from "./pasteboard-board";
import type { Payload } from "./pasteboard-items";

const CLASS = "UIPasteboard";

const bytesOf = (value: Payload): Uint8Array =>
  typeof value === "string" ? new TextEncoder().encode(value) : value;

/** UIPasteboard's typed accessors for lists of strings and URLs, and its item-set queries. */
export function installPasteboardSets(
  host: PasteboardHost,
  get: (self: number) => Board,
  edit: (board: Board, change: () => void) => Promise<void>,
): void {
  const replace = async (
    self: number,
    list: number,
    type: string,
    convert: (item: number) => string,
  ) => {
    const board = get(self),
      items = list ? host.items(list).map((item) => new Map([[type, convert(item)]])) : [];
    await edit(board, () => {
      board.items = items;
    });
  };
  const collect = (board: Board, type: string): Payload[] =>
    board.items.flatMap((item) => item.get(type) ?? []);
  host.method(CLASS, false, "strings", (self) => {
    const strings = collect(get(self), PasteboardType.Text).map((value) =>
      typeof value === "string" ? value : new TextDecoder().decode(value),
    );
    return strings.length ? host.property(strings) : 0;
  });
  host.method(CLASS, false, "setStrings:", (self, args) =>
    replace(self, args(Argument.First), PasteboardType.Text, (item) => {
      if (!host.isKind(item, "NSString"))
        throw new GuestRaise(ExceptionName.InvalidArgument, "setStrings: expects NSString objects");
      return host.text(item);
    }),
  );
  host.method(CLASS, false, "URLs", (self) => {
    const urls = collect(get(self), PasteboardType.Url).flatMap((value) =>
      typeof value === "string" && URL.canParse(value) ? [host.url(new URL(value))] : [],
    );
    return urls.length ? host.array(urls) : 0;
  });
  host.method(CLASS, false, "setURLs:", (self, args) =>
    replace(self, args(Argument.First), PasteboardType.Url, (item) => {
      const url = host.urlValue(item);
      if (!url)
        throw new GuestRaise(ExceptionName.InvalidArgument, "setURLs: expects NSURL objects");
      return url.href;
    }),
  );
  installItemSets(host, get);
}

function installItemSets(host: PasteboardHost, get: (self: number) => Board): void {
  const members = async (board: Board, set: number): Promise<number[]> => {
    const all = board.items.map((_, index) => index);
    if (!set) return all;
    return (await host.indexList(set)).filter((index) => index < board.items.length);
  };
  host.method(CLASS, false, "itemSetWithPasteboardTypes:", (self, args) => {
    const types = host.items(args(Argument.First)).map((type) => host.text(type)),
      matching = get(self).items.flatMap((item, index) =>
        types.some((type) => item.has(type)) ? [index] : [],
      );
    return matching.length ? host.indexSet(matching) : 0;
  });
  host.method(CLASS, false, "pasteboardTypesForItemSet:", async (self, args) => {
    const board = get(self),
      types = (await members(board, args(Argument.First))).map((index) => [
        ...(board.items[index]?.keys() ?? []),
      ]);
    return types.length ? host.property(types) : 0;
  });
  host.method(CLASS, false, "containsPasteboardTypes:inItemSet:", async (self, args) => {
    const board = get(self),
      types = host.items(args(Argument.First)).map((type) => host.text(type));
    return Number(
      (await members(board, args(Argument.Second))).some((index) =>
        types.some((type) => board.items[index]?.has(type)),
      ),
    );
  });
  for (const [selector, convert] of [
    ["dataForPasteboardType:inItemSet:", bytesOf],
    ["valuesForPasteboardType:inItemSet:", (value: Payload) => value],
  ] as const)
    host.method(CLASS, false, selector, async (self, args) => {
      const board = get(self),
        type = host.text(args(Argument.First)),
        values = (await members(board, args(Argument.Second))).flatMap(
          (index) => board.items[index]?.get(type) ?? [],
        );
      return values.length ? host.property(values.map(convert)) : 0;
    });
}
