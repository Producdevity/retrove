export function joined(parts: readonly Uint8Array[]): Uint8Array {
  if (parts.length === 1 && parts[0]) return parts[0];
  const output = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    output.set(part, at);
    at += part.length;
  }
  return output;
}
const FIRST_CAPACITY = 1024;
/** Collects bytes one or many at a time, up to a limit. */
export class ByteList {
  private buffer = new Uint8Array(FIRST_CAPACITY);
  length = 0;
  constructor(private readonly limit: number) {}
  get full(): boolean {
    return this.length >= this.limit;
  }
  private reserve(count: number): void {
    if (this.length + count <= this.buffer.length) return;
    const grown = new Uint8Array(
      Math.max(this.buffer.length + this.buffer.length, this.length + count),
    );
    grown.set(this.buffer);
    this.buffer = grown;
  }
  push(byte: number): void {
    this.reserve(1);
    this.buffer[this.length++] = byte;
  }
  append(bytes: Uint8Array): void {
    this.reserve(bytes.length);
    this.buffer.set(bytes, this.length);
    this.length += bytes.length;
  }
  at(index: number): number {
    return this.buffer[index] ?? 0;
  }
  result(): Uint8Array {
    return this.buffer.subarray(0, this.length);
  }
}
