import { WORD_BYTES } from "../../abi/scalars";
import { nsEncodingFor, replacePercentEscapes } from "../string-encodings";
import { decodeText } from "../text/encoding";
import { isDecomposable, UrlComponent, urlPart, urlRanges } from "../url-parts";
import { allocatorDenied } from "./allocator";
import { bridge } from "./bridge";
import { encoded } from "./encoding";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const URL_CLASS = "NSURL";
const NOT_FOUND = -1;
/** CFRange CFURLGetByteRangeForComponent(CFURLRef, CFURLComponentType, CFRange *), its result in memory. */
const RangeArgument = { Result: 0, Url: 1, Component: 2, Surrounded: 3 } as const;
const { First, Second, Third, Fourth, Fifth } = Argument;
const BYTE_MASK = 0xff;
const encoder = new TextEncoder();

/** The text of a URL, as every function that reports its bytes sees it. */
export function urlText(host: CoreFoundationHost): (url: number) => Promise<string> {
  return async (url) => {
    const text = await host.send(url, "relativeString");
    return typeof text === "number" && text ? host.text(text) : "";
  };
}

/** The CFURL functions that make URLs of bytes and give the bytes back. */
export function urlBytesFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const tools = bridge(host),
    textOf = urlText(host);
  const fromText = async (text: string, base: number): Promise<number> => {
    const string = host.makeString(text);
    try {
      return await tools.copy(tools.cls(URL_CLASS), "URLWithString:relativeToURL:", [string, base]);
    } finally {
      await host.release(string);
    }
  };
  const fromBytes: CoreFoundationFunction = (a) => {
    if (allocatorDenied(host, a(First)) || !a(Second) || !a(Third)) return 0;
    const text = decodeText(host.cpu.read(a(Second), a(Third)), nsEncodingFor(a(Fourth)));
    return text === null ? 0 : fromText(text, a(Fifth));
  };
  const fromPath = async (path: Uint8Array, directory: number, base: number): Promise<number> => {
    if (!path.length) return 0;
    const buffer = host.zero(path.length + 1);
    host.cpu.write(buffer, path);
    try {
      return await tools.copy(
        tools.cls(URL_CLASS),
        "fileURLWithFileSystemRepresentation:isDirectory:relativeToURL:",
        [buffer, directory & BYTE_MASK, base],
      );
    } finally {
      host.heap.free(buffer);
    }
  };
  const writeRange = (at: number, location: number, length: number): void => {
    host.write(at, location >>> 0);
    host.write(at + WORD_BYTES, length);
  };
  return {
    _CFURLCreateWithBytes: fromBytes,
    _CFURLCreateAbsoluteURLWithBytes: fromBytes,
    _CFURLCreateFromFileSystemRepresentationRelativeToBase: (a) =>
      a(Second) ? fromPath(host.cpu.read(a(Second), a(Third)), a(Fourth), a(Fifth)) : 0,
    _CFURLCreateWithFileSystemPathRelativeToBase: (a) =>
      a(Second) ? fromPath(encoder.encode(host.text(a(Second))), a(Fourth), a(Fifth)) : 0,
    _CFURLCreateData: async (a) => {
      const bytes = encoded(await textOf(a(Second)), a(Third));
      if (!bytes || allocatorDenied(host, a(First))) return 0;
      return tools.owned(host.foundation.property(bytes));
    },
    _CFURLGetBytes: async (a) => {
      const bytes = encoder.encode(await textOf(a(First)));
      if (!a(Second)) return bytes.length;
      if (bytes.length > (a(Third) | 0)) return NOT_FOUND;
      host.cpu.write(a(Second), bytes);
      return bytes.length;
    },
    _CFURLGetByteRangeForComponent: async (a) => {
      const text = await textOf(a(RangeArgument.Url)),
        range = urlRanges(text).get(a(RangeArgument.Component)),
        surrounded = a(RangeArgument.Surrounded);
      if (range?.present) writeRange(a(First), range.start, range.end - range.start);
      else writeRange(a(First), NOT_FOUND, 0);
      if (surrounded && range)
        writeRange(surrounded, range.outerStart, range.outerEnd - range.outerStart);
      else if (surrounded) writeRange(surrounded, NOT_FOUND, 0);
    },
    ...partFunctions(host, textOf),
  };
}

/** The parts of a URL that keep their percent escapes. */
function partFunctions(
  host: CoreFoundationHost,
  textOf: (url: number) => Promise<string>,
): Record<string, CoreFoundationFunction> {
  const copy =
    (component: number): CoreFoundationFunction =>
    async (a) => {
      const part = urlPart(await textOf(a(First)), component);
      return part === undefined ? 0 : host.makeString(part);
    };
  return {
    _CFURLCanBeDecomposed: async (a) => Number(isDecomposable(await textOf(a(First)))),
    _CFURLCopyPath: copy(UrlComponent.Path),
    _CFURLCopyNetLocation: copy(UrlComponent.NetLocation),
    _CFURLCopyStrictPath: async (a) => {
      const path = urlPart(await textOf(a(First)), UrlComponent.Path);
      const absolute = path?.startsWith("/") ?? false;
      if (a(Second)) host.cpu.write(a(Second), Uint8Array.of(Number(absolute)));
      return path ? host.makeString(absolute ? path.slice(1) : path) : 0;
    },
    _CFURLCopyParameterString: async (a) => {
      const part = urlPart(await textOf(a(First)), UrlComponent.ParameterString);
      const text =
        part && replacePercentEscapes(part, a(Second) ? host.text(a(Second)) : undefined);
      return text === undefined ? 0 : host.makeString(text);
    },
  };
}
