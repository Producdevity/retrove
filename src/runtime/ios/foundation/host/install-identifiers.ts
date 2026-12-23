import { Argument } from "../../objc/host";
import { uuidBytes, uuidText, UUID_BYTES, UUID_TEXT } from "../uuid-text";
import { HEX_RADIX, NIL_UUID } from "./constants";
import type { FoundationContext } from "./types";

export function installUuids(ctx: FoundationContext): void {
  const { method, hostClass, h, string, autorelease, retain, destroy } = ctx;
  hostClass("NSUUID", "NSObject");
  method("NSUUID", true, "UUID", () => autorelease(h.newUUID()));
  method("NSUUID", false, "init", (self) => h.newUUID(undefined, self));
  method("NSUUID", false, "initWithUUIDString:", (self, args) => {
    const value = args(Argument.First) ? ctx.text(args(Argument.First)) : "";
    if (UUID_TEXT.test(value)) return h.newUUID(value, self);
    destroy(self);
    return 0;
  });
  method("NSUUID", false, "initWithUUIDBytes:", (self, args) =>
    h.newUUID(uuidText(ctx.cpu.read(args(Argument.First), UUID_BYTES)), self),
  );
  method("NSUUID", false, "getUUIDBytes:", (self, args) =>
    ctx.cpu.write(args(Argument.First), uuidBytes(h.uuidString(self))),
  );
  method("NSUUID", false, "isEqual:", (self, args) => {
    const other = args(Argument.First);
    return Number(ctx.isKind(other, "NSUUID") && h.uuidString(self) === h.uuidString(other));
  });
  method("NSUUID", false, "hash", (self) =>
    new DataView(uuidBytes(h.uuidString(self)).buffer).getUint32(0),
  );
  method("NSUUID", false, "UUIDString", (self) => string(h.uuidString(self)));
  method("NSUUID", false, "description", (self) =>
    string(`<__NSConcreteUUID 0x${self.toString(HEX_RADIX)}> ${h.uuidString(self)}`),
  );
  method("NSUUID", false, "copy", retain);
  method("NSUUID", false, "dealloc", (self) => {
    h.forgetUUID(self);
    destroy(self);
  });
  hostClass("ASIdentifierManager", "NSObject");
  let noAdvertisingId: number | undefined;
  method("ASIdentifierManager", true, "sharedManager", h.singleton("ASIdentifierManager"));
  method("ASIdentifierManager", false, "isAdvertisingTrackingEnabled", () => 0);
  method("ASIdentifierManager", false, "advertisingTrackingEnabled", () => 0);
  method("ASIdentifierManager", false, "advertisingIdentifier", () => {
    noAdvertisingId ??= h.newUUID(NIL_UUID);
    return noAdvertisingId;
  });
}
