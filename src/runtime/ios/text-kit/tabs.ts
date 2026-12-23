import { floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { TabStop } from "../uikit/text/layout";
import { DEFAULT_STOPS } from "../uikit/text/tab-stop-property";
import { DEFAULT_TAB_INTERVAL } from "../uikit/text/tab-stops";
import { Class, type TextKitHost } from "./host";

/** A paragraph style that sets no stops has this many. */
const DEFAULT_COUNT = 12;
interface Tab extends TabStop {
  /** An NSDictionary this tab retains, or 0. */
  readonly options: number;
}

/** NSTextTab, and the stops paragraph styles are laid out with. */
export function installTextTabs(host: TextKitHost, items: (array: number) => number[]): void {
  const { service, text } = host,
    klass = service.hostClass(Class.Tab, "NSObject"),
    tabs = new Map<number, Tab>();
  const make = (tab: Tab): number => {
    const pointer = service.alloc(klass);
    tabs.set(pointer, tab);
    return pointer;
  };
  let defaults = 0;
  service.method(Class.Tab, true, DEFAULT_STOPS, async () => {
    if (defaults) return defaults;
    const made = Array.from({ length: DEFAULT_COUNT }, (_, index) =>
      make({ location: (index + 1) * DEFAULT_TAB_INTERVAL, alignment: 0, options: 0 }),
    );
    defaults = service.retain(service.array(made));
    for (const tab of made) await service.release(tab);
    return defaults;
  });
  host.method(Class.Tab, "initWithTextAlignment:location:options:", (self, args) => {
    tabs.set(self, {
      alignment: args(Argument.First),
      location: floatFromBits(args(Argument.Second)),
      options: args(Argument.Third) ? service.retain(args(Argument.Third)) : 0,
    });
    return self;
  });
  host.method(Class.Tab, "alignment", (self) => tabs.get(self)?.alignment ?? 0);
  host.method(Class.Tab, "location", (self) => floatBits(tabs.get(self)?.location ?? 0));
  host.method(Class.Tab, "options", async (self) => {
    const options = tabs.get(self)?.options;
    return options || service.send(service.classNamed("NSDictionary"), "dictionary");
  });
  service.method(Class.Tab, true, "columnTerminatorsForLocale:", async (_klass, args) => {
    const locale =
      args(Argument.First) ||
      Number(await service.send(service.classNamed("NSLocale"), "systemLocale"));
    const separator = await service.send(locale, "objectForKey:", [
      service.string("kCFLocaleDecimalSeparatorKey"),
    ]);
    return service.send(
      service.classNamed("NSCharacterSet"),
      "characterSetWithCharactersInString:",
      [Number(separator)],
    );
  });
  // Tabs never change, so a copy is the same object.
  for (const selector of ["copy", "copyWithZone:"])
    host.method(Class.Tab, selector, (self) => service.retain(self));
  host.method(Class.Tab, "isEqual:", async (self, args) => {
    const own = tabs.get(self),
      other = tabs.get(args(Argument.First));
    if (own === other) return 1;
    if (own?.location !== other?.location || own?.alignment !== other?.alignment) return 0;
    if (!own?.options || !other?.options) return Number(own?.options === other?.options);
    return service.send(own.options, "isEqualToDictionary:", [other.options]);
  });
  host.method(Class.Tab, "hash", (self) => Math.round(tabs.get(self)?.location ?? 0));
  host.method(Class.Tab, "dealloc", async (self) => {
    const options = tabs.get(self)?.options;
    tabs.delete(self);
    if (options) await service.release(options);
    service.destroy(self);
  });
  text.styles.parts.tabs = (array) =>
    items(array)
      .flatMap((pointer) => tabs.get(pointer) ?? [])
      .toSorted((first, second) => first.location - second.location);
}
