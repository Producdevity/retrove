import { textBytes } from "../../graphics/pdf/file/characters";
import type { PdfObject } from "../../graphics/pdf/file/objects";
import { BOXES, type BoxName, type Rect } from "../../graphics/pdf/file/pages";
import { ALL_PERMISSIONS, Permission, Security } from "../../graphics/pdf/file/security";
import { keyLength, type Encryption, type PageBoxes } from "../../graphics/pdf/write/document";
import { string } from "../../graphics/pdf/write/objects";
import { floatFromBits, WORD_BYTES } from "../abi/scalars";
import { selfNamed } from "../frameworks/framework";
import { dateText, documentBytes } from "./texts";

const PREFIX = "kCGPDFContext";
/** Apple's names for the entries of a document, whose values are taken to be the names. */
export const CONTEXT_KEYS: ReadonlyMap<string, string> = new Map(
  selfNamed(
    [
      ...["Title", "Author", "Subject", "Keywords", "Creator", "OwnerPassword", "UserPassword"],
      ...["EncryptionKeyLength", "AllowsPrinting", "AllowsCopying", ...BOXES],
    ]
      .map((name) => PREFIX + name)
      .join(" "),
  ),
);
const RECT_FLOATS = 4;
const ID_BYTES = 16;
const PASSWORD_BYTES = 32;
const PRODUCER = "Quartz PDFContext";
const TEXT_ENTRIES = ["Title", "Author", "Subject", "Keywords", "Creator"];

/** The values of an auxiliary dictionary by the ends of their keys. */
export type ContextValues = ReadonlyMap<string, unknown>;
export const contextValues = (
  entries: ReadonlyArray<readonly [string, number]>,
  value: (pointer: number) => unknown,
): ContextValues =>
  new Map(
    entries
      .filter(([key]) => key.startsWith(PREFIX))
      .map(([key, pointer]) => [key.slice(PREFIX.length), value(pointer)]),
  );

const entryText = (value: unknown): string | undefined => {
  if (typeof value === "string") return value;
  return Array.isArray(value)
    ? value.filter((item) => typeof item === "string").join(", ")
    : undefined;
};
/** The document information dictionary of a new file. */
export function documentInfo(values: ContextValues, now: Date): Record<string, PdfObject> {
  const info: Record<string, PdfObject> = {
    Producer: string(textBytes(PRODUCER)),
    CreationDate: string(textBytes(dateText(now))),
    ModDate: string(textBytes(dateText(now))),
  };
  for (const name of TEXT_ENTRIES) {
    const text = entryText(values.get(name));
    if (text !== undefined) info[name] = string(documentBytes(text));
  }
  return info;
}
export const fileIdentifier = (): Uint8Array => crypto.getRandomValues(new Uint8Array(ID_BYTES));

/** The encryption an owner password asks for. */
export function documentEncryption(values: ContextValues, id: Uint8Array): Encryption | undefined {
  const password = (name: string) => {
    const value = values.get(name);
    return typeof value === "string" ? documentBytes(value).slice(0, PASSWORD_BYTES) : undefined;
  };
  const owner = password("OwnerPassword");
  if (!owner) return undefined;
  const refused = (name: string, permission: number) =>
    values.get(name) === false || values.get(name) === 0 ? permission : 0;
  const permissions =
    ALL_PERMISSIONS &
    ~(refused("AllowsPrinting", Permission.Print) | refused("AllowsCopying", Permission.Copy));
  const bits = values.get("EncryptionKeyLength"),
    keyBytes = keyLength(typeof bits === "number" ? bits : undefined);
  const security = Security.create(
    { owner, user: password("UserPassword") ?? new Uint8Array(0) },
    ...([permissions, id, keyBytes] as const),
  );
  return { security, permissions, keyBytes };
}

function rectOf(value: unknown): Rect | undefined {
  if (!(value instanceof Uint8Array) || value.length < RECT_FLOATS * WORD_BYTES) return undefined;
  const view = new DataView(value.buffer, value.byteOffset),
    float = (index: number) => floatFromBits(view.getUint32(index * WORD_BYTES, true));
  return normalized(Array.from({ length: RECT_FLOATS }, (_, index) => float(index)));
}
/** A rectangle with a positive size; undefined when it is empty. */
export function normalized([x = 0, y = 0, width = 0, height = 0]: readonly number[]):
  | Rect
  | undefined {
  if (!width || !height || ![x, y, width, height].every(Number.isFinite)) return undefined;
  return [
    ...([Math.min(x, x + width), Math.min(y, y + height)] as const),
    ...([Math.abs(width), Math.abs(height)] as const),
  ];
}
/** The boxes of a page: its own, then the ones of the document. */
export function pageBoxes(page: ContextValues, document: ContextValues, mediaBox: Rect): PageBoxes {
  const boxes: Partial<Record<BoxName, Rect>> = {};
  for (const name of BOXES) {
    const rect = rectOf(page.get(name)) ?? rectOf(document.get(name));
    if (rect) boxes[name] = rect;
  }
  return { ...boxes, MediaBox: boxes.MediaBox ?? mediaBox };
}
