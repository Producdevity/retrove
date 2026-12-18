import type { GeometryHeap, GeometryHost } from "../../graphics/core-graphics/geometry";
import { UIKIT_FLOAT_DATA } from "./exported-symbols";

const FLOAT_BYTES = 4;

/** Guest memory holding each CGFloat constant UIKit exports as data, by symbol. */
export function uikitFloatData(cpu: GeometryHost, heap: GeometryHeap): Map<string, number> {
  const constants = new Map<string, number>();
  for (const [name, values] of Object.entries(UIKIT_FLOAT_DATA)) {
    const view = new DataView(new ArrayBuffer(values.length * FLOAT_BYTES));
    values.forEach((value, index) => view.setFloat32(index * FLOAT_BYTES, value, true));
    const address = heap.zero(view.byteLength);
    cpu.write(address, new Uint8Array(view.buffer));
    constants.set(name, address);
  }
  return constants;
}
