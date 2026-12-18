import { Argument } from "../../objc/host";
import { JSON_INDENT, JSON_PRETTY_PRINTED } from "./constants";
import { installJsonReading, jsonError } from "./install-json-reading";
import type { FoundationContext } from "./types";

const SYSTEM_LOCALE = "en_US_POSIX";
const INVALID_OBJECT = "Invalid top-level type in JSON write";

export function installNullAndJson(ctx: FoundationContext): void {
  const { method, hostClass, h, string, isKind } = ctx;
  hostClass("NSNull", "NSObject");
  method("NSNull", true, "null", h.singleton("NSNull"));
  method("NSNull", false, "copy", ctx.retain);
  method("NSNull", false, "description", () => string("<null>"));
  hostClass("NSJSONSerialization", "NSObject");
  const validJSON = (pointer: number): boolean => {
    try {
      return isKind(pointer, "NSArray") || isKind(pointer, "NSDictionary")
        ? JSON.stringify(h.unbox(pointer)) !== undefined
        : false;
    } catch {
      return false;
    }
  };
  method("NSJSONSerialization", true, "isValidJSONObject:", (_, args) =>
    Number(validJSON(args(0))),
  );
  method("NSJSONSerialization", true, "dataWithJSONObject:options:error:", (_, args) => {
    const source = args(0);
    const options = args(1);
    const out = args(Argument.Third);
    if (!validJSON(source)) {
      if (out) ctx.write(out, jsonError(ctx, INVALID_OBJECT));
      return 0;
    }
    const indent = options & JSON_PRETTY_PRINTED ? JSON_INDENT : 0;
    const data = new TextEncoder().encode(JSON.stringify(h.unbox(source), null, indent));
    const pointer = ctx.heap.alloc(data.length);
    try {
      ctx.cpu.write(pointer, data);
      return ctx.autorelease(ctx.dataFrom(pointer, data.length));
    } finally {
      ctx.heap.free(pointer);
    }
  });
  installJsonReading(ctx);
}

export interface Locales {
  /** The ICU identifier of an NSLocale; nil is the current locale. */
  identifier: (pointer: number) => string;
  current: () => number;
}

export function installLocales(ctx: FoundationContext): Locales {
  const { method, hostClass, h, string, text, alloc, autorelease } = ctx;
  hostClass("NSLocale", "NSObject");
  const identifier = () => h.primaryLanguage().replaceAll("-", "_");
  method("NSLocale", true, "preferredLanguages", () =>
    autorelease(ctx.array(h.languages().map((language) => string(language)))),
  );
  method("NSLocale", true, "currentLocale", h.singleton("NSLocale"));
  const localeIds = new Map<number, string>();
  method("NSLocale", false, "localeIdentifier", (self) =>
    string(localeIds.get(self) ?? identifier()),
  );
  method("NSLocale", false, "initWithLocaleIdentifier:", (self, args) => {
    if (args(0)) localeIds.set(self, text(args(0)));
    return self;
  });
  method("NSLocale", true, "localeWithLocaleIdentifier:", (cls, args) => {
    const self = alloc(cls);
    if (args(0)) localeIds.set(self, text(args(0)));
    return autorelease(self);
  });
  method("NSLocale", true, "autoupdatingCurrentLocale", h.singleton("NSLocale"));
  let system = 0;
  method("NSLocale", true, "systemLocale", (cls) => {
    if (!system) {
      system = alloc(cls);
      localeIds.set(system, SYSTEM_LOCALE);
    }
    return system;
  });
  return {
    identifier: (pointer) => (pointer ? (localeIds.get(pointer) ?? identifier()) : identifier()),
    current: h.singleton("NSLocale"),
  };
}
