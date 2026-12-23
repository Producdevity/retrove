import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import { Argument, type HostMethod } from "../objc/host";
import { DescriptorKey, FONT_DESCRIPTOR, SymbolicTrait, TEXT_STYLES } from "./font-attributes";
import type { FontDescriptors } from "./font-descriptors";
import { familyOfName } from "./font-catalog";
import type { FontHost, Fonts } from "./fonts";
import { objectResult, structureMethod } from "./host";

const MATRIX_WORDS = 6;
const FACE_KEYS = [DescriptorKey.Name, DescriptorKey.Face, DescriptorKey.Visible] as const;
/** The key UIKit archives the attributes under. */
const ARCHIVED = "UIFontDescriptorAttributes";
const words = (args: (index: number) => number, first: number): number[] =>
  Array.from({ length: MATRIX_WORDS }, (_, index) => args(first + index));

type Define = (selector: string, body: HostMethod) => void;

/** The methods of UIFontDescriptor. */
export function installFontDescriptorMethods(host: FontHost, store: FontDescriptors): void {
  installFactories(host, store);
  installAttributes(host, store);
  installDerived(host, store);
  installValueMethods(host, store);
}
function installFactories(host: FontHost, store: FontDescriptors): void {
  const method: Define = (selector, body) => host.method(FONT_DESCRIPTOR, true, selector, body);
  method("fontDescriptorWithName:size:", async (_klass, args) => {
    const size = floatFromBits(args(Argument.Second));
    return store.make(
      new Map([
        [DescriptorKey.Name, args(Argument.First)],
        [DescriptorKey.Size, await store.size(size)],
      ]),
    );
  });
  method("fontDescriptorWithName:matrix:", async (_klass, args) =>
    store.make(
      new Map([
        [DescriptorKey.Name, args(Argument.First)],
        [DescriptorKey.Matrix, await store.matrix(words(args, Argument.Second))],
      ]),
    ),
  );
  method("fontDescriptorWithFontAttributes:", async (_klass, args) =>
    store.make(await store.fromDictionary(args(Argument.First))),
  );
  method("preferredFontDescriptorWithTextStyle:", async (_klass, args) => {
    const preset = TEXT_STYLES[host.text(args(Argument.First))];
    return store.make(
      new Map([
        [DescriptorKey.TextStyle, args(Argument.First)],
        [DescriptorKey.Size, await store.size(preset?.size ?? 0)],
        ...(preset?.bold
          ? ([[DescriptorKey.Traits, await store.traits(SymbolicTrait.Bold)]] as const)
          : []),
      ]),
    );
  });
}

function installAttributes(host: FontHost, store: FontDescriptors): void {
  const method: Define = (selector, body) => host.method(FONT_DESCRIPTOR, false, selector, body);
  method("init", (self) => store.assign(self, new Map()));
  method("initWithFontAttributes:", async (self, args) =>
    store.assign(self, await store.fromDictionary(args(Argument.First))),
  );
  method("fontAttributes", (self) => store.dictionary(store.get(self).values));
  method("objectForKey:", (self, args) =>
    args(Argument.First) ? store.attribute(self, host.text(args(Argument.First))) : 0,
  );
  method("postscriptName", (self) => store.attribute(self, DescriptorKey.Name));
  method("pointSize", (self) => floatBits(store.get(self).size));
  method("symbolicTraits", async (self) => {
    const { traits, values } = store.get(self);
    if (values.has(DescriptorKey.Traits)) return traits;
    return (await store.matches(self, new Set()))[0]?.traits ?? 0;
  });
  host.structure(
    FONT_DESCRIPTOR,
    false,
    "matrix",
    structureMethod((self, _args, destination) =>
      store
        .get(self)
        .matrix.forEach((value, index) =>
          host.write(destination + index * WORD_BYTES, floatBits(value)),
        ),
    ),
  );
  method("matchingFontDescriptorsWithMandatoryKeys:", async (self, args) => {
    const keys = new Set<string>(),
      set = args(Argument.First);
    for (const key of Object.values(DescriptorKey))
      if (set && (await host.send(set, "containsObject:", [host.string(key)]))) keys.add(key);
    const list = objectResult(await host.send(await host.loadClass("NSMutableArray"), "array"));
    for (const face of await store.matches(self, keys)) {
      const found = await store.derived(
        self,
        [DescriptorKey.Traits, ...FACE_KEYS],
        new Map([
          [DescriptorKey.Name, host.string(face.postScript)],
          [DescriptorKey.Family, host.string(face.family)],
        ]),
      );
      await host.send(list, "addObject:", [found]);
    }
    return list;
  });
}

/** Descriptors made from others. */
function installDerived(host: FontHost, store: FontDescriptors): void {
  const method: Define = (selector, body) => host.method(FONT_DESCRIPTOR, false, selector, body);
  /** The family stays when a name that also chose the style goes. */
  const family = (self: number) => {
    const { name, family: own } = store.get(self);
    const found = own ?? (name && (store.fonts.familyOf(name) ?? familyOfName(name)));
    return found ? ([[DescriptorKey.Family, host.string(found)]] as const) : [];
  };
  method("fontDescriptorWithSize:", async (self, args) =>
    store.derived(
      self,
      [],
      new Map([[DescriptorKey.Size, await store.size(floatFromBits(args(Argument.First)))]]),
    ),
  );
  method("fontDescriptorWithFamily:", (self, args) =>
    store.derived(self, FACE_KEYS, new Map([[DescriptorKey.Family, args(Argument.First)]])),
  );
  method("fontDescriptorWithFace:", (self, args) =>
    store.derived(
      self,
      [...FACE_KEYS, DescriptorKey.Traits],
      new Map([...family(self), [DescriptorKey.Face, args(Argument.First)]]),
    ),
  );
  method("fontDescriptorWithMatrix:", async (self, args) =>
    store.derived(
      self,
      [],
      new Map([[DescriptorKey.Matrix, await store.matrix(words(args, Argument.First))]]),
    ),
  );
  method("fontDescriptorWithSymbolicTraits:", async (self, args) =>
    store.derived(
      self,
      FACE_KEYS,
      new Map([...family(self), [DescriptorKey.Traits, await store.traits(args(Argument.First))]]),
    ),
  );
  method("fontDescriptorByAddingAttributes:", async (self, args) =>
    store.derived(self, [], await store.fromDictionary(args(Argument.First))),
  );
}

function installValueMethods(host: FontHost, store: FontDescriptors): void {
  const method: Define = (selector, body) => host.method(FONT_DESCRIPTOR, false, selector, body);
  // Descriptors never change, so a copy is the same object.
  for (const selector of ["copy", "copyWithZone:"]) method(selector, (self) => host.retain(self));
  method("isEqual:", async (self, args) => {
    const other = args(Argument.First);
    if (self === other) return 1;
    if (!store.has(other)) return 0;
    const [own, theirs] = [store.get(self).values, store.get(other).values];
    if (own.size !== theirs.size) return 0;
    for (const [key, value] of own)
      if (!(await host.send(value, "isEqual:", [theirs.get(key) ?? 0]))) return 0;
    return 1;
  });
  method("hash", (self) => Math.round(store.get(self).size) + store.get(self).values.size);
  method("encodeWithCoder:", async (self, args) => {
    const attributes = await store.dictionary(store.get(self).values);
    await host.send(args(Argument.First), "encodeObject:forKey:", [
      attributes,
      host.string(ARCHIVED),
    ]);
  });
  method("initWithCoder:", async (self, args) => {
    const attributes = objectResult(
      await host.send(args(Argument.First), "decodeObjectForKey:", [host.string(ARCHIVED)]),
    );
    return store.assign(self, await store.fromDictionary(attributes));
  });
  method("dealloc", async (self) => {
    await store.forget(self);
    host.destroy(self);
  });
}

/** The methods of UIFont that convert to and from descriptors. */
export function installFontBridge(host: FontHost, fonts: Fonts, store: FontDescriptors): void {
  host.method("UIFont", true, "fontWithDescriptor:size:", (_klass, args) =>
    store.font(args(Argument.First), floatFromBits(args(Argument.Second))),
  );
  host.method("UIFont", true, "preferredFontForTextStyle:", (_klass, args) => {
    const preset = TEXT_STYLES[host.text(args(Argument.First))];
    return fonts.preferred(preset?.size, Boolean(preset?.bold));
  });
  host.method("UIFont", false, "fontDescriptor", async (self) =>
    store.make(await store.describe(fonts.get(self))),
  );
}
