import { KeyStatus } from "../constants";
import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { pointerResult } from "../../objc/runtime-types";
import { structureMethod } from "../../uikit/host";
import type { ReadingContext } from "../reading/context";
import { timeArgument } from "../reading/guest-values";
import { replace } from "../reading/instances";
import { writeTime } from "../time";
import { ITEM, MUTABLE_ITEM } from "./item-state";
import type { ItemState } from "./item-state";

const MILLISECONDS = 1000;
/** The part of an ID3 picture that is the picture. */
const PICTURE_DATA = "data";
const TIMES = ["time", "duration"] as const;

const setterOf = (name: string): string => `set${name.slice(0, 1).toUpperCase()}${name.slice(1)}:`;

/** The value as other kinds of objects; zero where it cannot be one. */
function installValues({ host, maker, metadata }: ReadingContext): void {
  const { host: media } = maker.media,
    value = (selector: string, read: (state: ItemState) => number | Promise<number>) =>
      host.method(ITEM, false, selector, (self) => read(metadata.states.get(self)));
  value("stringValue", async ({ value: held }) => {
    if (!held) return 0;
    if (media.isKind(held, "NSString")) return held;
    return media.isKind(held, "NSNumber") ? pointerResult(await host.send(held, "stringValue")) : 0;
  });
  value("numberValue", ({ value: held }) => {
    if (!held || media.isKind(held, "NSNumber")) return held;
    const text = media.isKind(held, "NSString") ? media.text(held).trim() : "",
      number = text ? Number(text) : NaN;
    return Number.isNaN(number) ? 0 : media.foundation.number(number);
  });
  value("dateValue", ({ value: held }) => {
    if (!held || media.isKind(held, "NSDate")) return held;
    const time = media.isKind(held, "NSString") ? Date.parse(media.text(held)) : NaN;
    return Number.isNaN(time)
      ? 0
      : media.foundation.property(new Date(Math.floor(time / MILLISECONDS) * MILLISECONDS));
  });
  value("dataValue", async ({ value: held }) => {
    if (!held || media.isKind(held, "NSData")) return held;
    if (media.isKind(held, "NSDictionary"))
      return pointerResult(await host.send(held, "objectForKey:", [host.string(PICTURE_DATA)]));
    return media.isKind(held, "NSString")
      ? media.foundation.property(new TextEncoder().encode(media.text(held)))
      : 0;
  });
}

/** AVMetadataItem and AVMutableMetadataItem. */
export function installMetadataItems(context: ReadingContext): void {
  const { host, metadata } = context,
    { states } = metadata;
  const method = (selector: string, implementation: HostMethod) =>
    host.method(ITEM, false, selector, implementation);
  const setter = (name: string, implementation: HostMethod) =>
    host.method(MUTABLE_ITEM, false, setterOf(name), implementation);
  method("init", (self) => metadata.start(self));
  method("copyWithZone:", (self) => metadata.create(ITEM, states.get(self)));
  method("mutableCopyWithZone:", (self) => metadata.create(MUTABLE_ITEM, states.get(self)));
  host.method(MUTABLE_ITEM, true, "metadataItem", () =>
    host.autorelease(metadata.create(MUTABLE_ITEM)),
  );
  for (const name of ["key", "value", "locale", "extraAttributes"] as const) {
    method(name, (self) => states.get(self)[name]);
    setter(name, (self, args) => {
      const state = states.get(self);
      return replace(host, state[name], args(0), (kept) => (state[name] = kept));
    });
  }
  method("keySpace", (self) => {
    const { keySpace } = states.get(self);
    return keySpace ? host.constant(keySpace) : 0;
  });
  setter("keySpace", (self, args) => {
    states.get(self).keySpace = args(0) ? host.text(args(0)) : undefined;
  });
  method("commonKey", (self) => {
    const key = metadata.commonKey(states.get(self));
    return key ? host.constant(key) : 0;
  });
  for (const name of TIMES) {
    host.structure(
      ITEM,
      false,
      name,
      structureMethod((self, _args, destination) =>
        writeTime(host, destination, states.get(self)[name]),
      ),
    );
    setter(name, (self, args) => {
      states.get(self)[name] = timeArgument(args, 0);
    });
  }
  method("statusOfValueForKey:error:", () => KeyStatus.Loaded);
  method("loadValuesAsynchronouslyForKeys:completionHandler:", async (_self, args) => {
    const handler = args(Argument.Second);
    if (handler) await host.background(handler, []);
  });
  method("dealloc", (self) => metadata.destroy(self));
  installValues(context);
}
