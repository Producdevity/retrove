import { ascii85, asciiHex, lzw, runLength } from "./encodings";
import { inflateBytes } from "./inflate";
import { arrayItems, Fields, fieldsOf, type PdfStream, type Resolver } from "./objects";
import { unpredicted } from "./predictor";

/** The decoded size at which a stream is cut off. */
const MAX_BYTES = 0x1000_0000;
/** What the bytes left after the filters are. */
export type DataFormat = "raw" | "jpeg" | "jpeg2000";
export interface StreamData {
  readonly bytes: Uint8Array;
  readonly format: DataFormat;
}
type Decode = (bytes: Uint8Array, parameters: Fields | undefined) => Uint8Array;
const flate: Decode = (bytes, parameters) =>
  unpredicted(inflateBytes(bytes, MAX_BYTES), parameters);
const lempelZiv: Decode = (bytes, parameters) =>
  unpredicted(lzw(bytes, parameters?.number("EarlyChange") !== 0, MAX_BYTES), parameters);
const hex: Decode = (bytes) => asciiHex(bytes, MAX_BYTES);
const base85: Decode = (bytes) => ascii85(bytes, MAX_BYTES);
const runs: Decode = (bytes) => runLength(bytes, MAX_BYTES);
/** By name, and by the short name inline images use. */
const DECODERS: ReadonlyMap<string, Decode> = new Map([
  ["FlateDecode", flate],
  ["Fl", flate],
  ["LZWDecode", lempelZiv],
  ["LZW", lempelZiv],
  ["ASCIIHexDecode", hex],
  ["AHx", hex],
  ["ASCII85Decode", base85],
  ["A85", base85],
  ["RunLengthDecode", runs],
  ["RL", runs],
  ["Crypt", (bytes) => bytes],
]);
const PICTURES: ReadonlyMap<string, DataFormat> = new Map([
  ["DCTDecode", "jpeg"],
  ["DCT", "jpeg"],
  ["JPXDecode", "jpeg2000"],
]);

/** The contents of a stream; undefined when it needs a filter that is not here. */
export function streamData(resolver: Resolver, stream: PdfStream): StreamData | undefined {
  const fields = new Fields(resolver, stream.dictionary);
  const listed = (...names: string[]) => {
    const value = fields.get(...names);
    return arrayItems(resolver, value) ?? (value.kind === "null" ? [] : [value]);
  };
  const filters = listed("Filter", "F"),
    parameters = listed("DecodeParms", "DP");
  let bytes = stream.raw;
  for (const [index, filter] of filters.entries()) {
    const name = filter.kind === "name" ? filter.value : "";
    const format = PICTURES.get(name);
    if (format) return { bytes, format };
    const decode = DECODERS.get(name);
    if (!decode) return undefined;
    bytes = decode(bytes, fieldsOf(resolver, parameters[index]));
  }
  return { bytes, format: "raw" };
}
