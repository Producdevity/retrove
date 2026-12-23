import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { newDictionary, ownedProperty } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { describedPlanes, describeFormat } from "./format-dictionaries";
import { addPixelFormat, pixelFormatCodes, pixelFormatOf } from "./pixel-formats";
import { VideoStatus } from "./pixel-buffers";

/** The CVPixelFormatDescription functions and those for IOSurfaces, which apps cannot have. */
export function pixelFormatFunctions(host: MediaHost): Record<string, CoreFoundationFunction> {
  const registered = new Map<number, number>();
  return {
    _CVPixelFormatDescriptionCreateWithPixelFormatType: (a) => {
      const code = a(1) >>> 0,
        own = registered.get(code),
        format = pixelFormatOf(code);
      if (allocatorDenied(host, a(0))) return 0;
      if (own) return host.retain(own);
      return format ? ownedProperty(host, describeFormat(format)) : 0;
    },
    _CVPixelFormatDescriptionArrayCreateWithAllPixelFormatTypes: (a) =>
      allocatorDenied(host, a(0))
        ? 0
        : ownedProperty(host, [...new Set([...pixelFormatCodes(), ...registered.keys()])]),
    _CVPixelFormatDescriptionRegisterDescriptionWithPixelFormatType: async (a) => {
      const [description, code] = [a(0), a(1) >>> 0];
      if (!description || !host.isKind(description, "NSDictionary")) return;
      const planes = describedPlanes(host, description),
        copy = await newDictionary(host);
      await host.send(copy, "addEntriesFromDictionary:", [description]);
      const previous = registered.get(code);
      registered.set(code, copy);
      if (previous) await host.release(previous);
      if (planes) addPixelFormat(code, planes);
    },
    // IOSurface is private on iOS 7: no app can own one, and no buffer here is backed by one.
    _CVPixelBufferCreateWithIOSurface: (a) => {
      if (a(Argument.Fourth)) host.write(a(Argument.Fourth), 0);
      return VideoStatus.InvalidArgument;
    },
    _CVPixelBufferGetIOSurface: () => 0,
  };
}
