import { ByteWriter } from "./bytes";

const TIFF_MAGIC = 42;
const FIRST_IFD = 8;
const ORIENTATION_TAG = 0x0112;
const SHORT_TYPE = 3;
const ENTRIES = 1;
const VALUE_PAD = 0;

/** Exif APP1 body (without marker or length) holding only the orientation tag. */
export function TIFF_ORIENTATION_SEGMENT(orientation: number): Uint8Array {
  const writer = new ByteWriter();
  writer.ascii("Exif\0\0MM");
  writer.uint16(TIFF_MAGIC);
  writer.uint32(FIRST_IFD);
  writer.uint16(ENTRIES);
  writer.uint16(ORIENTATION_TAG);
  writer.uint16(SHORT_TYPE);
  writer.uint32(ENTRIES);
  writer.uint16(orientation);
  writer.uint16(VALUE_PAD);
  writer.uint32(VALUE_PAD);
  return writer.result();
}
