import type { FrameworkHost } from "../frameworks/framework";
import { DataField } from "../foundation/data";
import { Argument } from "../objc/host";
import { GuestRaise } from "../objc/guest-raise";
import { pointerResult } from "../objc/runtime-types";
import { BluetoothClass } from "./constants";
import { isUuidSize, uuidBytes, uuidText } from "./uuid";

const CLASS = BluetoothClass.Identifier;
const HASH_FACTOR = 31;

/** CBUUID: a Bluetooth number or a full identifier, equal by its bytes. */
export function installIdentifiers({ core, foundation, service: host }: FrameworkHost): void {
  const { memory } = core;
  const values = new Map<number, Uint8Array>();
  const type = host.hostClass(CLASS, "NSObject");
  const create = (bytes: Uint8Array | undefined, source: string): number => {
    if (!bytes)
      throw new GuestRaise(
        "NSInternalInconsistencyException",
        `${source} does not represent a valid UUID`,
      );
    const self = host.alloc(type);
    values.set(self, bytes);
    return host.autorelease(self);
  };
  const bytesOf = (self: number): Uint8Array => values.get(self) ?? new Uint8Array();
  const fromText = (text: string): number => create(uuidBytes(text), `String ${text}`);
  host.method(CLASS, true, "UUIDWithString:", (_self, args) =>
    fromText(host.text(args(Argument.First))),
  );
  host.method(CLASS, true, "UUIDWithData:", (_self, args) => {
    const data = args(Argument.First);
    const length = data ? memory.read(data + DataField.Length) : 0;
    const bytes = isUuidSize(length)
      ? memory.bytes(memory.read(data + DataField.Bytes), length).slice()
      : undefined;
    return create(bytes, "Data");
  });
  host.method(CLASS, true, "UUIDWithNSUUID:", async (_self, args) => {
    const text = await host.send(args(Argument.First), "UUIDString");
    return fromText(host.text(pointerResult(text)));
  });
  host.method(CLASS, true, "UUIDWithCFUUID:", async (_self, args) => {
    const words = [0, args(Argument.First)];
    const text = foundation.cf.funcs["_CFUUIDCreateString"]?.((index) => words[index] ?? 0);
    const identifier = fromText(host.text(Number(text)));
    await host.release(Number(text));
    return identifier;
  });
  host.method(CLASS, false, "data", (self) => core.data.archivedData(bytesOf(self)));
  for (const selector of ["UUIDString", "description"])
    host.method(CLASS, false, selector, (self) => host.string(uuidText(bytesOf(self))));
  host.method(CLASS, false, "copy", (self) => host.retain(self));
  host.method(CLASS, false, "hash", (self) =>
    bytesOf(self).reduce((hash, byte) => (Math.imul(hash, HASH_FACTOR) + byte) >>> 0, 0),
  );
  host.method(CLASS, false, "isEqual:", (self, args) => {
    const other = values.get(args(Argument.First));
    return Number(other !== undefined && uuidText(other) === uuidText(bytesOf(self)));
  });
  host.method(CLASS, false, "dealloc", (self) => {
    values.delete(self);
    host.destroy(self);
  });
}
