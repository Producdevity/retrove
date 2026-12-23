import { tableContents } from "../../core-graphics/font-tables";
import type { PdfDocument } from "../file/document";
import type { Fields } from "../file/objects";
import { cffOutlines } from "./cff";
import type { OutlineFont } from "./outlines";
import { trueTypeOutlines } from "./truetype";
import { type1Outlines } from "./type1";

/** The font file inside a document, whichever of the three places holds it. */
export interface FontProgram {
  readonly font: OutlineFont;
  readonly trueType: boolean;
}
/** The first two bytes of a Type 1 file, in clear text or in the PC format. */
const isType1 = (bytes: Uint8Array) =>
  (bytes[0] === "%".charCodeAt(0) && bytes[1] === "!".charCodeAt(0)) || bytes[0] === PC_MARKER;
const PC_MARKER = 0x80;

/** The four letters `CFF ` as a table tag. */
const CFF_TAG = 0x4346_4620;

/** The glyphs of a TrueType or OpenType file. */
export function openTypeFont(bytes: Uint8Array): FontProgram | undefined {
  const compact = tableContents(bytes, CFF_TAG),
    outlines = compact && cffOutlines(compact);
  if (outlines) return { font: outlines, trueType: false };
  const font = trueTypeOutlines(bytes);
  return font && { font, trueType: true };
}
export function embeddedFont(
  document: PdfDocument,
  descriptor: Fields | undefined,
): FontProgram | undefined {
  const stream = descriptor?.stream("FontFile3", "FontFile2") ?? descriptor?.stream("FontFile"),
    bytes = stream && document.data(stream)?.bytes;
  if (!bytes?.length) return undefined;
  if (isType1(bytes)) {
    const font = type1Outlines(bytes);
    return font && { font, trueType: false };
  }
  const program = openTypeFont(bytes);
  if (program) return program;
  const bare = cffOutlines(bytes);
  return bare && { font: bare, trueType: false };
}
