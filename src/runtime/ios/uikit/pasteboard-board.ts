import type { FoundationHost } from "../objc/host";
import type { PasteboardItem } from "./pasteboard-items";

export const PasteboardType = {
  Text: "public.utf8-plain-text",
  Url: "public.url",
  Color: "com.apple.uikit.color",
} as const;
export const PasteboardName = {
  General: "com.apple.UIKit.pboard.general",
  Find: "com.apple.UIKit.pboard.find",
} as const;
export const PasteboardNotification = {
  Changed: "UIPasteboardChangedNotification",
  Removed: "UIPasteboardRemovedNotification",
} as const;
export const PasteboardInfoKey = {
  Added: "UIPasteboardChangedTypesAddedKey",
  Removed: "UIPasteboardChangedTypesRemovedKey",
} as const;
/** The image representations an app may have stored, best first. */
export const IMAGE_TYPES = [
  "public.png",
  "public.jpeg",
  "com.compuserve.gif",
  "public.tiff",
] as const;

export interface Board {
  readonly name: string;
  readonly key: string;
  items: PasteboardItem[];
  persistent: boolean;
  changes: number;
}
export interface PasteboardHost extends FoundationHost {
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
  /** An autoreleased NSArray of objects. */
  array(values: number[]): number;
  /** An autoreleased NSIndexSet holding `indexes`. */
  indexSet(indexes: readonly number[]): Promise<number>;
  /** The members of an NSIndexSet in ascending order. */
  indexList(set: number): Promise<number[]>;
  /** Posts to the default NSNotificationCenter, with `info` as userInfo when given. */
  notify(
    name: string,
    object: number,
    info?: Readonly<Record<string, readonly string[]>>,
  ): Promise<void>;
}
/** The first item's value for a type, which is what the single-value accessors read. */
export const valueOf = (board: Board, type: string) => board.items[0]?.get(type);
/** Every type any item holds, in order of first appearance. */
export const typesOf = (board: Board): string[] => [
  ...new Set(board.items.flatMap((item) => [...item.keys()])),
];
