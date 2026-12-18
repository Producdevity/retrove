import { HEX_RADIX } from "./constants";
import { installPasteboards } from "../../uikit/pasteboard";
import { indexList, makeIndexSet } from "../collections/index-sets";
import { installCalendars } from "../calendar/bindings";
import { installNumberFormatter } from "../number-formatter";
import type { Locales } from "./install-json-locale";
import { installDates } from "../dates";
import { installCloudStore } from "../cloud-store";
import { DEFAULTS_CHANGED, installUserDefaults, type DefaultsStorage } from "../user-defaults";
import {
  DataField,
  MILLISECONDS_PER_SECOND,
  PHYSICAL_MEMORY_BYTES,
  PROCESSOR_COUNT,
} from "./constants";
import { bundleIdentifier, cloudStoreKey, preferenceDomain, suitePreferencesKey } from "./identity";
import type { FoundationContext } from "./types";

export function installServices(ctx: FoundationContext, locales: Locales): void {
  const { hostClass, method, h, isKind } = ctx;
  const dates = installDates({
    hostClass,
    method,
    alloc: ctx.alloc,
    destroy: ctx.destroy,
    retain: ctx.retain,
    autorelease: ctx.autorelease,
    isDate: (pointer) => isKind(pointer, "NSDate"),
  });
  ctx.late.dates.set(dates);
  installCalendars({
    hostClass,
    method,
    alloc: ctx.alloc,
    destroy: ctx.destroy,
    autorelease: ctx.autorelease,
    retain: ctx.retain,
    release: ctx.release,
    text: ctx.text,
    string: ctx.string,
    write: ctx.write,
    referenceTime: dates.referenceTime,
    createDate: dates.create,
    property: h.property,
    unbox: h.unbox,
    structureMethod: ctx.structureMethod,
    localeIdentifier: locales.identifier,
    currentLocale: locales.current,
    items: ctx.items,
    read: ctx.read,
  });
  installNumbers(ctx, locales);
  installPasteboards({
    hostClass,
    method,
    alloc: ctx.alloc,
    destroy: ctx.destroy,
    retain: ctx.retain,
    release: ctx.release,
    autorelease: ctx.autorelease,
    text: ctx.text,
    string: ctx.string,
    write: ctx.write,
    isKind,
    items: ctx.items,
    property: h.property,
    entries: h.entries,
    url: h.url,
    urlValue: (pointer) => ctx.state.urls.get(pointer),
    identifier: bundleIdentifier(ctx.ipa),
    unique: () => crypto.randomUUID(),
    array: (values) => ctx.array(values),
    indexList: (set) => indexList(ctx, set),
    indexSet: (indexes) => makeIndexSet(ctx, indexes),
    notify: async (name, object, info) => {
      const manager = Number(
        await ctx.send(h.classPointer("NSNotificationCenter"), "defaultCenter"),
      );
      if (info)
        await ctx.send(manager, "postNotificationName:object:userInfo:", [
          ctx.string(name),
          object,
          h.property(info),
        ]);
      else await ctx.send(manager, "postNotificationName:object:", [ctx.string(name), object]);
    },
    bytes: (pointer) =>
      ctx.cpu.read(ctx.read(pointer + DataField.Bytes), ctx.read(pointer + DataField.Length)),
    read: (key) => globalThis.localStorage?.getItem(key) ?? null,
    save: (key, value) => {
      if (value === null) globalThis.localStorage?.removeItem(key);
      else globalThis.localStorage?.setItem(key, value);
    },
  });
  installDefaults(ctx);
}

function localPreferences(key: string): DefaultsStorage {
  return {
    read: () => {
      try {
        const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(key) ?? "{}");
        return parsed;
      } catch {
        return {};
      }
    },
    write: (values) => {
      try {
        if (!globalThis.localStorage) return false;
        globalThis.localStorage.setItem(key, JSON.stringify(values));
        return true;
      } catch {
        return false;
      }
    },
  };
}

function installDefaults(ctx: FoundationContext): void {
  const { h, read, names } = ctx;
  const host = {
    hostClass: ctx.hostClass,
    method: ctx.method,
    text: ctx.text,
    string: ctx.string,
    retain: ctx.retain,
    autorelease: ctx.autorelease,
    singleton: h.singleton,
    property: h.property,
    plist: h.plist,
    className: (pointer: number) => {
      const cls = pointer && read(pointer);
      return [...names].find(([, value]) => value === cls)?.[0] ?? "nil";
    },
    warn: (message: string, details: Record<string, unknown>) => {
      ctx.diagnostic("warn", "foundation", message, details);
    },
  };
  const center = () => h.classPointer("NSNotificationCenter");
  installUserDefaults({
    ...host,
    url: (pointer) => ctx.state.urls.get(pointer),
    makeURL: (value) => h.url(value),
    fileURL: h.fileURL,
    suiteStorage: (name) => localPreferences(suitePreferencesKey(ctx.ipa, name)),
    notify: async (self) => {
      const manager = await ctx.send(center(), "defaultCenter");
      await ctx.send(Number(manager), "postNotificationName:object:", [
        ctx.string(DEFAULTS_CHANGED),
        self,
      ]);
    },
    identifier: bundleIdentifier(ctx.ipa),
    globals: {
      AppleLanguages: h.languages(),
      AppleLocale: h.primaryLanguage().replaceAll("-", "_"),
    },
    storage: localPreferences(preferenceDomain(ctx.ipa)),
  });
  installCloudStore({ ...host, storage: localPreferences(cloudStoreKey(ctx.ipa)) });
}

export function installProcessInfo(ctx: FoundationContext): void {
  const { method, h } = ctx;
  ctx.hostClass("NSProcessInfo", "NSObject");
  method("NSProcessInfo", true, "processInfo", h.singleton("NSProcessInfo"));
  method("NSProcessInfo", false, "globallyUniqueString", () =>
    ctx.string(`${crypto.randomUUID().toUpperCase()}-1-${Date.now().toString(HEX_RADIX)}`),
  );
  method("NSProcessInfo", false, "physicalMemory", () => PHYSICAL_MEMORY_BYTES);
  for (const name of ["processorCount", "activeProcessorCount"]) {
    method("NSProcessInfo", false, name, () => PROCESSOR_COUNT);
  }
  method("NSProcessInfo", false, "systemUptime", () => {
    h.bits.setFloat64(0, performance.now() / MILLISECONDS_PER_SECOND, true);
    return h.bits.getBigUint64(0, true);
  });
  method("NSProcessInfo", false, "environment", () => h.property({}));
}

function installNumbers(ctx: FoundationContext, locales: Locales): void {
  const { h } = ctx;
  installNumberFormatter({
    hostClass: ctx.hostClass,
    method: ctx.method,
    alloc: ctx.alloc,
    destroy: ctx.destroy,
    retain: ctx.retain,
    release: ctx.release,
    autorelease: ctx.autorelease,
    text: ctx.text,
    string: ctx.string,
    write: ctx.write,
    read: ctx.read,
    localeIdentifier: locales.identifier,
    currentLocale: locales.current,
    numberValue: (pointer) => {
      if (!pointer) return undefined;
      const value = h.unbox(pointer);
      return typeof value === "boolean"
        ? Number(value)
        : typeof value === "number"
          ? value
          : undefined;
    },
    number: (value) => h.number(value),
    decimal: async (text) => {
      const decimal = await ctx.send(
        h.classPointer("NSDecimalNumber"),
        "decimalNumberWithString:",
        [ctx.string(text)],
      );
      return typeof decimal === "number" ? decimal : 0;
    },
  });
}
