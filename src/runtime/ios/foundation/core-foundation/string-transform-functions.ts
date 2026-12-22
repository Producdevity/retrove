import { transformString } from "../text/string-transforms";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const LENGTH_OFFSET = 4;

/** CFStringTransform takes its range by pointer and leaves it covering the transformed text. */
export function stringTransforms(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const { text, makeString } = host;
  return {
    _CFStringTransform: (a) => {
      const value = text(a(0)),
        range = a(1);
      const start = range ? host.read(range) : 0,
        end = range ? start + host.read(range + LENGTH_OFFSET) : value.length;
      if (end > value.length) throw new Error("CFString range outside string");
      const result = transformString(
        value.slice(start, end),
        text(a(Argument.Third)),
        a(Argument.Fourth) !== 0,
      );
      makeString(value.slice(0, start) + result + value.slice(end), a(0));
      if (range) host.write(range + LENGTH_OFFSET, result.length);
      return 1;
    },
  };
}
