import { Argument } from "../../objc/host";
import { floatFromBits } from "../../abi/scalars";
import { archiveKey } from "./graph";
import { PropertyListCoding } from "./property-list-coding";
import {
  ARCHIVER,
  currentFields,
  storeKeyed,
  type ArchiverHost,
  type EncoderStates,
} from "./archiver-state";

/** The keyed scalar, object and byte encoders of NSKeyedArchiver. */
export function installKeyedValues(host: ArchiverHost, state: EncoderStates) {
  const set = (self: number, key: number, value: unknown) =>
    storeKeyed(host, state(self), key, value);
  host.method(ARCHIVER, false, "encodeObject:forKey:", async (self, args) => {
    const key = args(Argument.Second);
    set(self, key, await state(self).graph.encode(args(Argument.First)));
  });
  host.method(ARCHIVER, false, "encodeConditionalObject:forKey:", (self, args) => {
    const key = args(Argument.Second),
      current = state(self);
    set(self, key, undefined);
    current.graph.encodeConditional(
      currentFields(current),
      archiveKey(host.text(key)),
      args(Argument.First),
    );
  });
  host.method(ARCHIVER, false, PropertyListCoding.Encode, (self, args) =>
    set(self, args(Argument.Second), host.propertyList(args(Argument.First))),
  );
  host.method(ARCHIVER, false, "encodeBytes:length:forKey:", (self, args) =>
    set(
      self,
      args(Argument.Third),
      host.bytes(args(Argument.First), args(Argument.Second)).slice(),
    ),
  );
  for (const selector of ["encodeInt:forKey:", "encodeInt32:forKey:", "encodeInteger:forKey:"])
    host.method(ARCHIVER, false, selector, (self, args) =>
      set(self, args(Argument.Second), args(Argument.First) | 0),
    );
  host.method(ARCHIVER, false, "encodeBool:forKey:", (self, args) =>
    set(self, args(Argument.Second), Boolean(args(Argument.First))),
  );
  host.method(ARCHIVER, false, "encodeFloat:forKey:", (self, args) =>
    set(self, args(Argument.Second), floatFromBits(args(Argument.First))),
  );
  for (const [selector, kind] of [
    ["encodeDouble:forKey:", "double"],
    ["encodeInt64:forKey:", "integer"],
  ] as const)
    host.method(ARCHIVER, false, selector, (self, args) => {
      const bits = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));
      bits.setUint32(0, args(Argument.First), true);
      bits.setUint32(Uint32Array.BYTES_PER_ELEMENT, args(Argument.Second), true);
      set(
        self,
        args(Argument.Third),
        kind === "double" ? bits.getFloat64(0, true) : bits.getBigInt64(0, true),
      );
    });
}
