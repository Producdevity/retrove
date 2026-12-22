import { WORD_BYTES } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import { AXIS_FIELDS, FieldCount } from "./constants";

/** Version 0x0100 of Apple's packed structures: two 16-bit words, then the fields as floats. */
const VERSION_100 = 0x0100;
const Offset = { Version: 0, Size: 2, Fields: 4 } as const;
const structureBytes = (fields: number) => Offset.Fields + fields * WORD_BYTES;

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function encodeSnapshot(values: Float32Array): Uint8Array {
  const bytes = new Uint8Array(structureBytes(values.length)),
    view = viewOf(bytes);
  view.setUint16(Offset.Version, VERSION_100, true);
  view.setUint16(Offset.Size, bytes.length, true);
  for (const [index, value] of values.entries())
    view.setFloat32(Offset.Fields + index * WORD_BYTES, value, true);
  return bytes;
}
function compatible(bytes: Uint8Array, fields: number): boolean {
  const size = structureBytes(fields),
    view = viewOf(bytes);
  return (
    bytes.length >= size &&
    view.getUint16(Offset.Version, true) === VERSION_100 &&
    view.getUint16(Offset.Size, true) >= size
  );
}
/** The values in snapshot data, within the ranges elements have, or nothing if it is not any. */
export function decodeSnapshot(bytes: Uint8Array, fields: number): Float32Array | undefined {
  if (!compatible(bytes, fields)) return undefined;
  const view = viewOf(bytes);
  return Float32Array.from({ length: fields }, (_, index) => {
    const value = view.getFloat32(Offset.Fields + index * WORD_BYTES, true);
    return Math.min(1, Math.max(AXIS_FIELDS.has(index) ? -1 : 0, value || 0));
  });
}

interface SnapshotMemory {
  bytes(address: number, length: number): Uint8Array;
  writeBytes(address: number, bytes: Uint8Array): void;
  contents(data: number): Uint8Array;
  /** An autoreleased NSData. */
  data(bytes: Uint8Array): number;
}
/** The C functions between NSData and the snapshot structures. */
export function snapshotFunctions(
  memory: SnapshotMemory,
): Record<string, (args: GuestArguments) => number> {
  const fill = (fields: number) => (args: GuestArguments) => {
    const [target, data] = [args(0), args(1)];
    if (!target || !data) return 0;
    const bytes = memory.contents(data);
    if (!compatible(bytes, fields)) return 0;
    memory.writeBytes(target, bytes.slice(0, structureBytes(fields)));
    return 1;
  };
  const create = (fields: number) => (args: GuestArguments) => {
    const source = args(0);
    if (!source) return 0;
    const bytes = memory.bytes(source, structureBytes(fields)).slice(),
      view = viewOf(bytes);
    if (!view.getUint16(Offset.Version, true)) view.setUint16(Offset.Version, VERSION_100, true);
    if (!view.getUint16(Offset.Size, true)) view.setUint16(Offset.Size, bytes.length, true);
    return memory.data(bytes);
  };
  return {
    _GCGamepadSnapShotDataV100FromNSData: fill(FieldCount.Gamepad),
    _GCExtendedGamepadSnapShotDataV100FromNSData: fill(FieldCount.Extended),
    _NSDataFromGCGamepadSnapShotDataV100: create(FieldCount.Gamepad),
    _NSDataFromGCExtendedGamepadSnapShotDataV100: create(FieldCount.Extended),
  };
}
