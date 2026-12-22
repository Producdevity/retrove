import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "../core-graphics/context-calls";
import type { InstalledFont } from "../fonts/installed";
import { storeWords } from "./guest-values";
import type { CoreTextPlatform } from "./host";

/** CTFontManagerError. */
const Failure = {
  FileNotFound: 101,
  UnrecognizedFormat: 103,
  AlreadyRegistered: 105,
  NotRegistered: 201,
  SystemRequired: 203,
} as const;
const ForUrl = { Url: 0, Error: 2 } as const;
const ForFont = { Font: 0, Error: 1 } as const;

/** Registering the fonts an app loads by itself, so that names find them. */
export function fontManagerImports(platform: CoreTextPlatform): Imports {
  const { installed, host, memory, graphicsFonts } = platform;
  const fail = async (code: number, url: number, output: number): Promise<number> => {
    if (output) storeWords(memory, output, [await host.fontError(code, url)]);
    return 0;
  };
  /** Names must be new; a font whose names are taken is registered already. */
  const register = (font: InstalledFont): boolean => {
    if (font.names.some((name) => installed.find(name))) return false;
    installed.register(font);
    return true;
  };
  return {
    _CTFontManagerRegisterFontsForURL: async (a: GuestArguments) => {
      const url = a(ForUrl.Url),
        path = url ? await platform.urlPath(url) : null;
      const bytes = path === null ? undefined : await platform.readFile(path);
      if (path === null || !bytes) return fail(Failure.FileNotFound, url, a(ForUrl.Error));
      await installed.ready();
      const font = await installed.open({ bytes, path });
      if (!font) return fail(Failure.UnrecognizedFormat, url, a(ForUrl.Error));
      if (register(font)) return 1;
      font.unload();
      return fail(Failure.AlreadyRegistered, url, a(ForUrl.Error));
    },
    _CTFontManagerUnregisterFontsForURL: async (a: GuestArguments) => {
      const url = a(ForUrl.Url),
        path = url ? await platform.urlPath(url) : null;
      const font = path === null ? undefined : installed.at(path);
      if (!font) return fail(Failure.NotRegistered, url, a(ForUrl.Error));
      installed.forget(font);
      return 1;
    },
    _CTFontManagerRegisterGraphicsFont: async (a: GuestArguments) => {
      const font = graphicsFonts.get(a(ForFont.Font));
      if (!font) return fail(Failure.UnrecognizedFormat, 0, a(ForFont.Error));
      await installed.ready();
      return font.installed && register(font.installed)
        ? 1
        : fail(Failure.AlreadyRegistered, 0, a(ForFont.Error));
    },
    _CTFontManagerUnregisterGraphicsFont: async (a: GuestArguments) => {
      const font = graphicsFonts.get(a(ForFont.Font));
      if (font && !font.installed) return fail(Failure.SystemRequired, 0, a(ForFont.Error));
      const known = installed.all().find((each) => each === font?.installed);
      if (!known) return fail(Failure.NotRegistered, 0, a(ForFont.Error));
      installed.forget(known);
      return 1;
    },
  };
}
