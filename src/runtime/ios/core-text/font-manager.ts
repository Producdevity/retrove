import { fontManagerImports } from "../../graphics/core-text/font-manager-imports";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import type { CoreTextExtras } from "./context";
import type { OpenedFonts } from "./font-descriptors";

const Arg = { Urls: 0, Scope: 1, Errors: 2 } as const;

/** Registering several files at once, and describing fonts without registering them. */
export function managerFunctions(extras: CoreTextExtras, opened: OpenedFonts): GuestFunctions {
  const { access, service, items, descriptors, send } = extras,
    { platform } = access(),
    single = fontManagerImports(platform);
  /** Runs a function on every URL and collects the errors. */
  const each = (name: "Register" | "Unregister") => async (a: GuestArguments) => {
    const errors: number[] = [],
      output = platform.memory.allocate(Uint32Array.BYTES_PER_ELEMENT);
    for (const url of items(a(Arg.Urls))) {
      const args = [url, a(Arg.Scope), output];
      const done = await single[`_CTFontManager${name}FontsForURL`]?.((index) => args[index] ?? 0);
      if (!done) errors.push(extras.read(output));
    }
    platform.memory.free(output);
    if (a(Arg.Errors))
      extras.write(a(Arg.Errors), errors.length ? service.retain(service.array(errors)) : 0);
    for (const error of errors) await service.release(error);
    return Number(!errors.length);
  };
  return {
    _CTFontManagerRegisterFontsForURLs: each("Register"),
    _CTFontManagerUnregisterFontsForURLs: each("Unregister"),
    _CTFontManagerCreateFontDescriptorsFromURL: async (a: GuestArguments) => {
      const attributes = a(0) ? await opened.atUrl(a(0)) : undefined;
      return attributes ? service.retain(service.array([await descriptors.make(attributes)])) : 0;
    },
    _CTFontManagerCreateFontDescriptorFromData: async (a: GuestArguments) => {
      if (!a(0)) return 0;
      const address = await send(a(0), "bytes"),
        length = await send(a(0), "length");
      const bytes = platform.memory.read(address, length).slice();
      const font = await platform.installed.open({ bytes, path: undefined });
      return font ? service.retain(await descriptors.make(opened.attributes(font))) : 0;
    },
  };
}
