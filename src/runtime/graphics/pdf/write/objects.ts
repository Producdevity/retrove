import { textBytes } from "../file/characters";
import type { ByteList } from "../file/join";
import {
  pdfName,
  type PdfArray,
  type PdfDictionary,
  type PdfObject,
  type PdfReference,
  type PdfString,
} from "../file/objects";

const DECIMALS = 4;
const HEX = 16;
const BYTE_DIGITS = 2;

export const integer = (value: number): PdfObject => ({
  kind: "integer",
  value: Math.trunc(value),
});
export const real = (value: number): PdfObject => ({ kind: "real", value });
export const boolean = (value: boolean): PdfObject => ({ kind: "boolean", value });
export const string = (bytes: Uint8Array): PdfString => ({ kind: "string", bytes });
export const array = (items: readonly PdfObject[]): PdfArray => ({ kind: "array", items });
export const numbers = (values: readonly number[]): PdfArray => array(values.map(real));
export const name = pdfName;
/** A dictionary of the entries that are there. */
export const dictionary = (
  entries: Readonly<Record<string, PdfObject | undefined>>,
): PdfDictionary => ({
  kind: "dictionary",
  entries: new Map(
    Object.entries(entries).flatMap(([key, value]) => (value ? [[key, value] as const] : [])),
  ),
});

/** A number the way files hold it: no exponent and only the digits that matter. */
export function numberText(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const text = value.toFixed(DECIMALS);
  const short = text.replace(/\.?0+$/u, "");
  return short === "-0" ? "0" : short;
}
export const hexText = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(HEX).padStart(BYTE_DIGITS, "0")).join("");
const nameText = (value: string): string =>
  `/${value.replaceAll(/[^!$&'*-.0-;=?-Z\\^-z|]/gu, (character) => `#${hexText(textBytes(character))}`)}`;
const isEnclosed = (object: PdfObject) => ["name", "array", "dictionary"].includes(object.kind);

/** Changes the bytes of a string or stream before they are written. */
export type Seal = (bytes: Uint8Array) => Uint8Array;

export function writeObject(output: ByteList, object: PdfObject, seal: Seal): void {
  const text = (value: string) => output.append(textBytes(value));
  switch (object.kind) {
    case "null":
      return text("null");
    case "boolean":
      return text(String(object.value));
    case "integer":
      return text(String(object.value));
    case "real":
      return text(numberText(object.value));
    case "name":
      return text(nameText(object.value));
    case "string":
      return text(`<${hexText(seal(object.bytes))}>`);
    case "reference":
      return text(`${object.number} ${object.generation} R`);
    case "array":
      text("[");
      object.items.forEach((item, index) => {
        if (index) text(" ");
        writeObject(output, item, seal);
      });
      return text("]");
    case "dictionary":
      text("<<");
      for (const [key, value] of object.entries) {
        text(nameText(key));
        if (!isEnclosed(value)) text(" ");
        writeObject(output, value, seal);
      }
      return text(">>");
    case "stream": {
      const raw = seal(object.raw),
        entries = new Map([...object.dictionary.entries, ["Length", integer(raw.length)]]);
      writeObject(output, { kind: "dictionary", entries }, seal);
      text("\nstream\n");
      output.append(raw);
      return text("\nendstream");
    }
  }
}
export const reference = (number: number): PdfReference => ({
  kind: "reference",
  number,
  generation: 0,
});
