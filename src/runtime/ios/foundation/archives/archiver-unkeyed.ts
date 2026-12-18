import { Argument } from "../../objc/host";
import { ArchiveReference } from "./graph";
import { TypeCode, readScalar, scalarSize, typeCode } from "./objc-types";
import {
  ARCHIVER,
  currentFields,
  storeNext,
  type ArchiverHost,
  type EncoderStates,
} from "./archiver-state";

/** NSCoder's unkeyed methods, which a keyed archiver stores under the keys `$0`, `$1`, ... */
export function installUnkeyedValues(host: ArchiverHost, state: EncoderStates) {
  const encodeObject = async (self: number, object: number) => {
    const current = state(self);
    storeNext(current, await current.graph.encode(object));
  };
  for (const selector of ["encodeObject:", "encodeRootObject:", "encodeDataObject:"])
    host.method(ARCHIVER, false, selector, (self, args) =>
      encodeObject(self, args(Argument.First)),
    );
  host.method(ARCHIVER, false, "encodeConditionalObject:", (self, args) => {
    const current = state(self);
    const name = storeNext(current, undefined);
    current.graph.encodeConditional(currentFields(current), name, args(Argument.First));
  });
  host.method(ARCHIVER, false, "encodeBytes:length:", (self, args) => {
    storeNext(state(self), host.bytes(args(Argument.First), args(Argument.Second)).slice());
  });
  host.method(ARCHIVER, false, "encodeValueOfObjCType:at:", async (self, args) => {
    const type = host.cString(args(Argument.First)),
      address = args(Argument.Second),
      code = typeCode(type),
      current = state(self);
    switch (code) {
      case TypeCode.Object:
        return encodeObject(self, host.read(address));
      case TypeCode.CString: {
        const text = host.read(address);
        storeNext(
          current,
          text
            ? await current.graph.encode(host.string(host.cString(text)))
            : new ArchiveReference(0),
        );
        return;
      }
      default:
        storeNext(current, readScalar(code, host.bytes(address, scalarSize(code))));
    }
  });
}
