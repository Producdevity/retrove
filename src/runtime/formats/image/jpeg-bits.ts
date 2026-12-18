import { BYTE_BITS, BYTE_MASK } from "./bytes";
import type { HuffmanSpec } from "./jpeg-tables";

export interface CodeTable {
  readonly codes: ReadonlyMap<number, { readonly code: number; readonly length: number }>;
}
/** Canonical Huffman codes from the counts and symbols of a DHT segment. */
export function huffmanCodes(spec: HuffmanSpec): CodeTable {
  const codes = new Map<number, { code: number; length: number }>();
  let code = 0,
    symbol = 0;
  spec.counts.forEach((count, index) => {
    for (let i = 0; i < count; i++) {
      codes.set(spec.symbols[symbol++] ?? 0, { code: code++, length: index + 1 });
    }
    code <<= 1;
  });
  return { codes };
}

const STUFFING = 0xff;
const FILL_BIT = 1;
/** Entropy-coded data with 0xFF byte stuffing. */
export class BitWriter {
  private readonly output: number[] = [];
  private buffer = 0;
  private count = 0;
  bits(value: number, length: number): void {
    for (let bit = length - 1; bit >= 0; bit--) {
      this.buffer = (this.buffer << 1) | ((value >> bit) & 1);
      if (++this.count === BYTE_BITS) this.flush();
    }
  }
  code(table: CodeTable, symbol: number): void {
    const entry = table.codes.get(symbol);
    if (entry) this.bits(entry.code, entry.length);
  }
  private flush(): void {
    this.output.push(this.buffer & BYTE_MASK);
    if (this.buffer === STUFFING) this.output.push(0);
    this.buffer = 0;
    this.count = 0;
  }
  finish(): number[] {
    while (this.count !== 0) this.bits(FILL_BIT, 1);
    return this.output;
  }
}
