import type { GuestMemory } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";

const BITS_PER_BYTE = 8;
/** An address and the distance between its elements, in elements. */
export interface Stride {
  readonly address: number;
  readonly stride: number;
}
/** Reads the arguments of a call one after the other. */
export function argumentReader(args: GuestArguments) {
  let index = 0;
  const word = () => args(index++);
  return { word, vector: (): Stride => ({ address: word(), stride: word() | 0 }) };
}

type Elements = typeof Float32Array | typeof Int16Array;

/** Strided guest vectors; a stride of zero repeats one element, as for a scalar. */
export class Vectors {
  constructor(private readonly memory: GuestMemory) {}
  gather(from: Stride, count: number, Element: Elements = Float32Array): Float64Array {
    const values = new Float64Array(count),
      { stride } = from;
    if (!count) return values;
    const size = Element.BYTES_PER_ELEMENT,
      reach = (count - 1) * stride,
      first = Math.min(0, reach);
    const bytes = this.memory.read(from.address + first * size, (Math.abs(reach) + 1) * size);
    const elements = new Element(bytes.slice().buffer);
    for (let i = 0; i < count; i++) values[i] = elements[i * stride - first] ?? 0;
    return values;
  }
  scatter(to: Stride, values: Float32Array | Int16Array): void {
    const size = values.BYTES_PER_ELEMENT,
      bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
    if (to.stride === 1) {
      this.memory.write(to.address, bytes);
      return;
    }
    for (let i = 0; i < values.length; i++)
      this.memory.write(
        to.address + i * to.stride * size,
        bytes.subarray(i * size, (i + 1) * size),
      );
  }
  store(address: number, value: number): void {
    this.scatter({ address, stride: 1 }, Float32Array.of(value));
  }
}
/** The nearest short to a float cut to its integer part. */
export function shortFrom(value: number): number {
  const limit = 1 << (Int16Array.BYTES_PER_ELEMENT * BITS_PER_BYTE - 1);
  return Math.max(-limit, Math.min(limit - 1, Math.trunc(value)));
}
