import { after } from "../libc/files/eventually";
import { replacePercentEscapes } from "../foundation/string-encodings";
import type { ObjcCore } from "./core";
import type { FoundationFrameworks } from "./foundation-frameworks";
import { Argument, type GuestArguments } from "./host";
import type { GuestFunctions } from "./runtime-functions";
import { pointerResult } from "./runtime-types";
import { DataField } from "../foundation/data";

import { notificationFunctions } from "./notification-functions";
/** CoreFoundation functions that Foundation objects carry out. */
export function coreFoundationFunctions(
  core: ObjcCore,
  { foundation, input }: FoundationFrameworks,
): GuestFunctions {
  const { memory, messenger, ownership, strings } = core;
  const { text, makeString, string } = strings;
  return {
    ...notificationFunctions(core),
    _CFStringCreateWithFormat: (a: GuestArguments) =>
      after(
        foundation.formatted(a(Argument.Third), (index) => a(Argument.Fourth + index)),
        (value) => makeString(value),
      ),
    _CFStringAppendFormat: (a: GuestArguments) => {
      const target = a(Argument.First);
      return after(
        foundation.formatted(a(Argument.Third), (index) => a(Argument.Fourth + index)),
        (value) => {
          makeString(text(target) + value, target);
        },
      );
    },
    _CFStringCreateArrayBySeparatingStrings: (a: GuestArguments) =>
      input.array(
        text(a(Argument.Second))
          .split(text(a(Argument.Third)))
          .map(string),
      ),
    _CFBundleGetIdentifier: (a: GuestArguments) =>
      messenger.send(a(Argument.First), "bundleIdentifier"),
    _CFBundleGetInfoDictionary: (a: GuestArguments) =>
      messenger.send(a(Argument.First), "infoDictionary"),
    _CFDataGetBytes: (a: GuestArguments) => {
      const source = memory.read(a(Argument.First) + DataField.Bytes);
      memory.writeBytes(
        a(Argument.Fourth),
        memory.bytes(source + a(Argument.Second), a(Argument.Third)),
      );
    },
    _CFURLCopyQueryString: async (a: GuestArguments) => {
      const query = pointerResult(await messenger.send(a(Argument.First), "query"));
      if (!query) return 0;
      const leave = a(Argument.Second) ? text(a(Argument.Second)) : undefined;
      const value = replacePercentEscapes(text(query), leave);
      return value === undefined ? 0 : ownership.retain(string(value));
    },
  };
}
