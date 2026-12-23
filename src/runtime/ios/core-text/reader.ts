import { table, view } from "../../graphics/core-graphics/font-tables";

/** Reads the numbers of one table of a font file; every offset is from the start of the table. */
export class TableReader {
  private constructor(
    private readonly data: DataView,
    private readonly start: number,
  ) {}
  static open(bytes: Uint8Array | undefined, tag: string): TableReader | undefined {
    if (!bytes) return undefined;
    try {
      const data = view(bytes),
        start = table(data, tag);
      return start === undefined ? undefined : new TableReader(data, start);
    } catch {
      return undefined;
    }
  }
  u8 = (at: number): number => this.data.getUint8(this.start + at);
  i8 = (at: number): number => this.data.getInt8(this.start + at);
  u16 = (at: number): number => this.data.getUint16(this.start + at);
  i16 = (at: number): number => this.data.getInt16(this.start + at);
  u32 = (at: number): number => this.data.getUint32(this.start + at);
  i32 = (at: number): number => this.data.getInt32(this.start + at);
  bytes(at: number, length: number): Uint8Array {
    return new Uint8Array(this.data.buffer, this.data.byteOffset + this.start + at, length);
  }
}
/** What `read` gives, or nothing when the font is cut short. */
export function readable<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}
