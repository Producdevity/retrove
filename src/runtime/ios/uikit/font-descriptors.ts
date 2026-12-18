import { Argument, type HostMethod } from "../objc/host";
import { WORD_BYTES, floatBits, floatFromBits } from "../abi/scalars";
import { familyFace, familyOfName, isBold, isItalic } from "./font-catalog";
import { defaultFont, type Font, type Fonts } from "./fonts";
import { objectResult, structureMethod, type UIKitHost } from "./host";

const CLASS = "UIFontDescriptor";
const IDENTITY_TRANSFORM = [1, 0, 0, 1, 0, 0] as const;
export const SymbolicTrait = { Italic: 1, Bold: 2 } as const;
const DescriptorKey = {
  Name: "NSFontNameAttribute",
  Family: "NSFontFamilyAttribute",
  TextStyle: "NSCTFontUIUsageAttribute",
} as const;
/** The iOS 7 point size and weight of each text style at the default content size. */
const TEXT_STYLES: Readonly<Record<string, { size: number; bold: boolean }>> = {
  UICTFontTextStyleBody: { size: 17, bold: false },
  UICTFontTextStyleHeadline: { size: 17, bold: true },
  UICTFontTextStyleSubhead: { size: 15, bold: false },
  UICTFontTextStyleFootnote: { size: 13, bold: false },
  UICTFontTextStyleCaption1: { size: 12, bold: false },
  UICTFontTextStyleCaption2: { size: 11, bold: false },
};
interface Descriptor {
  name?: string | undefined;
  family?: string | undefined;
  size: number;
  traits: number;
  textStyle?: string | undefined;
}

function describeFont(font: Font): Descriptor {
  return {
    name: font.name,
    family: familyOfName(font.name),
    size: font.size,
    traits: (isBold(font) ? SymbolicTrait.Bold : 0) | (isItalic(font) ? SymbolicTrait.Italic : 0),
  };
}

async function fromAttributes(host: UIKitHost, dictionary: number): Promise<Descriptor> {
  const value: Descriptor = { size: 0, traits: 0 };
  if (!dictionary) return value;
  const text = async (key: string) => {
    const pointer = objectResult(await host.send(dictionary, "objectForKey:", [host.string(key)]));
    return pointer ? host.text(pointer) : undefined;
  };
  value.name = await text(DescriptorKey.Name);
  value.family = await text(DescriptorKey.Family);
  value.textStyle = await text(DescriptorKey.TextStyle);
  return value;
}

async function resolve(fonts: Fonts, descriptor: Descriptor, size: number): Promise<number> {
  const style = descriptor.textStyle ? TEXT_STYLES[descriptor.textStyle] : undefined;
  const points = size > 0 ? size : descriptor.size || (style?.size ?? defaultFont.size);
  const bold = Boolean(descriptor.traits & SymbolicTrait.Bold) || Boolean(style?.bold);
  const italic = Boolean(descriptor.traits & SymbolicTrait.Italic);
  const name =
    descriptor.name ?? (descriptor.family && familyFace(descriptor.family, bold, italic));
  const named = name ? await fonts.named(name, points) : 0;
  if (named) return named;
  return fonts.create({
    ...defaultFont,
    size: points,
    weight: bold ? "bold" : "normal",
    style: italic ? "italic" : "normal",
  });
}

interface Store {
  get(self: number): Descriptor;
  make(value: Descriptor): number;
  derived(self: number, change: Partial<Descriptor>): number;
  remove(self: number): void;
  set(self: number, value: Descriptor): void;
}
type Define = (classMethod: boolean, selector: string, body: HostMethod) => void;

function installInstanceMethods(host: UIKitHost, store: Store, method: Define): void {
  method(false, "init", (self) => {
    store.get(self);
    return self;
  });
  method(false, "initWithFontAttributes:", async (self, args) => {
    store.set(self, await fromAttributes(host, args(Argument.First)));
    return self;
  });
  method(false, "postscriptName", (self) => {
    const { name } = store.get(self);
    return name ? host.string(name) : 0;
  });
  method(false, "pointSize", (self) => floatBits(store.get(self).size));
  method(false, "symbolicTraits", (self) => store.get(self).traits);
  method(false, "fontDescriptorWithSize:", (self, args) =>
    store.derived(self, { size: floatFromBits(args(Argument.First)) }),
  );
  method(false, "fontDescriptorWithFamily:", (self, args) =>
    store.derived(self, { family: host.text(args(Argument.First)) }),
  );
  method(false, "fontDescriptorWithSymbolicTraits:", (self, args) =>
    store.derived(self, { name: undefined, traits: args(Argument.First) }),
  );
  method(false, "fontDescriptorByAddingAttributes:", async (self, args) =>
    store.make({ ...store.get(self), ...(await fromAttributes(host, args(Argument.First))) }),
  );
  host.structure(
    CLASS,
    false,
    "matrix",
    structureMethod((_self, _args, destination) =>
      IDENTITY_TRANSFORM.forEach((value, index) =>
        host.write(destination + index * WORD_BYTES, floatBits(value)),
      ),
    ),
  );
  method(false, "dealloc", (self) => {
    store.remove(self);
    host.destroy(self);
  });
}

function installFactories(
  host: UIKitHost,
  make: (value: Descriptor) => number,
  method: Define,
): void {
  method(true, "fontDescriptorWithName:size:", (_klass, args) =>
    make({
      name: host.text(args(Argument.First)),
      size: floatFromBits(args(Argument.Second)),
      traits: 0,
    }),
  );
  method(true, "fontDescriptorWithFontAttributes:", async (_klass, args) =>
    make(await fromAttributes(host, args(Argument.First))),
  );
  method(true, "preferredFontDescriptorWithTextStyle:", (_klass, args) => {
    const textStyle = host.text(args(Argument.First));
    const preset = TEXT_STYLES[textStyle];
    return make({
      size: preset?.size ?? 0,
      traits: preset?.bold ? SymbolicTrait.Bold : 0,
      textStyle,
    });
  });
}

function installFontBridge(host: UIKitHost, fonts: Fonts, store: Store): void {
  host.method("UIFont", true, "fontWithDescriptor:size:", (_klass, args) =>
    resolve(fonts, store.get(args(Argument.First)), floatFromBits(args(Argument.Second))),
  );
  host.method("UIFont", true, "preferredFontForTextStyle:", (_klass, args) => {
    const preset = TEXT_STYLES[host.text(args(Argument.First))];
    return resolve(
      fonts,
      { size: 0, traits: preset?.bold ? SymbolicTrait.Bold : 0 },
      preset?.size ?? 0,
    );
  });
  host.method("UIFont", false, "fontDescriptor", (self) =>
    store.make(describeFont(fonts.get(self))),
  );
}

/** UIFontDescriptor, plus the UIFont selectors that convert to and from it. */
export function installFontDescriptors(host: UIKitHost, fonts: Fonts): void {
  const klass = host.hostClass(CLASS, "NSObject");
  const descriptors = new Map<number, Descriptor>();
  const get = (self: number): Descriptor => {
    let value = descriptors.get(self);
    if (!value) descriptors.set(self, (value = { size: 0, traits: 0 }));
    return value;
  };
  const make = (value: Descriptor): number => {
    const pointer = host.alloc(klass);
    descriptors.set(pointer, value);
    return host.autorelease(pointer);
  };
  const method = (classMethod: boolean, selector: string, body: HostMethod) =>
    host.method(CLASS, classMethod, selector, body);

  const store: Store = {
    get,
    make,
    derived: (self, change) => make({ ...get(self), ...change }),
    remove: (self) => descriptors.delete(self),
    set: (self, value) => descriptors.set(self, value),
  };
  installFactories(host, make, method);
  installInstanceMethods(host, store, method);
  installFontBridge(host, fonts, store);
}
