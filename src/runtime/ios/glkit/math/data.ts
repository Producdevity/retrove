import type { GeometryHeap, GeometryHost } from "../../../graphics/core-graphics/geometry";
import { GlkDataSymbol } from "../constants";
import { IDENTITY3, IDENTITY4 } from "./matrix";
import { QUATERNION_IDENTITY } from "./quaternion";

const FLOAT_BYTES = 4;

/** Guest memory holding the identity values GLKit exports as data, by symbol. */
export function glkitIdentityData(cpu: GeometryHost, heap: GeometryHeap): Map<string, number> {
  const values: Readonly<Record<string, readonly number[]>> = {
    [GlkDataSymbol.Matrix3Identity]: IDENTITY3,
    [GlkDataSymbol.Matrix4Identity]: IDENTITY4,
    [GlkDataSymbol.QuaternionIdentity]: QUATERNION_IDENTITY,
  };
  const constants = new Map<string, number>();
  for (const [name, floats] of Object.entries(values)) {
    const view = new DataView(new ArrayBuffer(floats.length * FLOAT_BYTES));
    floats.forEach((value, index) => view.setFloat32(index * FLOAT_BYTES, value, true));
    const address = heap.zero(view.byteLength);
    cpu.write(address, new Uint8Array(view.buffer));
    constants.set(name, address);
  }
  return constants;
}
